import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { agreedFor, isDirect } from "@/lib/order-approval";
import { PART_QUOTED, partQuoted } from "@/lib/part-quotes";
import { sendPurchaseOrder } from "@/lib/po-send";
import { tellRequester } from "@/lib/requester-notify";
import { orderDetails } from "@/lib/supplier-sites";
import { settle, sitesOf } from "@/lib/supplier-sites-server";

type HeldOrder = { totalAmount: unknown; /** What someone has since agreed to, if it's more than the request said. */ approvedTotal?: unknown; requisition: { totalAmount: unknown; customFieldAnswers?: unknown } | null; lineItems: { lineTotal: unknown }[] };

/** Pure. Only what the approvers agreed to goes out by itself: from a request, fully priced, and for no more than was approved. */
export function mayRelease(o: HeldOrder): boolean {
  return !!o.requisition && o.lineItems.length > 0 && o.lineItems.every(l => Number(l.lineTotal) > 0) && Number(o.totalAmount) <= Math.max(agreedFor(o), Number(o.approvedTotal ?? 0)) + 0.01;
}

/**
 * A new supplier has just been approved, or has signed the contract an order waited for. Orders that were approved earlier and only waiting for that go out now, and an
 * award that couldn't become an order does. Anything that needs a person's eye (no price, a higher total) stays a draft.
 */
export async function releaseHeldOrders(opts: { organizationId: string; supplierId: string; actor: { id?: string; name: string }; /** What they were waiting for. "waived" is a contract that someone decided isn't needed. */ because?: "supplier" | "contract" | "waived"; /** Only what this request is waiting for. */ requisitionId?: string }): Promise<{ sent: number; left: number }> {
  const { organizationId, supplierId } = opts, signed = opts.because === "contract", waived = opts.because === "waived";
  const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId, status: "ACTIVE" } });
  if (!supplier) return { sent: 0, left: 0 };
  let sent = 0, left = 0;

  // Awards first. Loaded late: sourcing also changes suppliers.
  const awards = opts.requisitionId ? [] : await prisma.sourcingEvent.findMany({ where: { organizationId, status: "AWARDED", awardedPoId: null, awardedContractId: null, requisitionId: { not: null }, invites: { some: { supplierId, status: "SUBMITTED" } } }, select: { id: true, awardedInviteId: true, ownerId: true, organization: { select: { id: true, name: true } }, invites: { where: { supplierId }, select: { id: true } } } });
  const { createPoFromAward } = await import("@/lib/sourcing-actions");
  for (const e of awards.filter(a => a.invites.some(i => i.id === a.awardedInviteId))) {
    const owner = await prisma.user.findFirst({ where: { id: opts.actor.id ?? e.ownerId, organizationId }, select: { id: true, name: true } });
    if (!owner) { left++; continue; }
    const r = await createPoFromAward({ org: e.organization, profile: owner, id: e.id });
    // One dearer than was approved is raised, but waits for someone to agree to it.
    if (r.status === 201 && (r.json as { purchaseOrder: { status: string } }).purchaseOrder.status === "SENT") sent++; else left++;
  }

  const held = await prisma.purchaseOrder.findMany({
    where: { organizationId, supplierId, status: "DRAFT", requisition: { ...(opts.requisitionId && { id: opts.requisitionId }), ...(waived ? {} : signed ? { requireContract: true } : { OR: [{ sourcingEventId: null }, { requireContract: true }, { customFieldAnswers: { path: [PART_QUOTED], not: Prisma.AnyNull } }] }), status: { in: ["APPROVED", "PO_CREATED"] } } },
    include: { lineItems: { select: { lineTotal: true } }, requisition: { select: { id: true, requisitionNumber: true, title: true, totalAmount: true, sourcingEventId: true, requireContract: true, customFieldAnswers: true, requestor: { select: { name: true, email: true } } } } }, orderBy: { createdAt: "asc" }, take: 50,
  });
  const won = new Set((held.length ? await prisma.sourcingEvent.findMany({ where: { organizationId, awardedPoId: { in: held.map(o => o.id) } }, select: { awardedPoId: true } }) : []).map(e => e.awardedPoId));
  const places = held.length ? await sitesOf(organizationId, [supplierId]) : new Map();
  for (const o of held) {
    // Whoever wrote this one said they'd send it themselves.
    if (o.routingMethod === "MANUAL" && isDirect(o.requisition?.customFieldAnswers)) { left++; continue; }
    if (!mayRelease(o)) { left++; continue; }
    // Onboarding may have corrected the address or terms copied when the order was drawn up.
    const site = settle(places, supplierId, o.siteId, o.deliveryAddress), d = orderDetails(supplier, site);
    await prisma.purchaseOrder.update({ where: { id: o.id }, data: { siteId: site?.id ?? null, ...((!o.requisition?.sourcingEventId || (partQuoted(o.requisition.customFieldAnswers) !== null && !won.has(o.id))) && { supplierEmail: d.supplierEmail }), paymentTerms: o.paymentTerms ?? d.paymentTerms, routingMethod: site?.poTransmissionMethod ?? supplier.poTransmissionMethod ?? o.routingMethod, cxmlEndpoint: d.cxmlEndpoint ?? o.cxmlEndpoint } });
    const r = await sendPurchaseOrder({ poId: o.id, organizationId, actorName: `Ocriwa (sent once ${waived ? "no contract was needed" : signed ? "the contract was signed" : "the supplier was approved"})` });
    if ("error" in r) { left++; if (!r.waits) console.error("[release] order not sent, left as DRAFT:", r.error); continue; }
    sent++;
    if (o.requisition) await tellRequester(o.requisition, "ordered", { poNumber: o.poNumber, supplier: supplier.name, signed, waived });
  }
  return { sent, left };
}
