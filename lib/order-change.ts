import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { LIVE_ORDER } from "@/lib/order-status";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { sendPurchaseOrder } from "@/lib/po-send";
import { planRevision, reviseOrder, type Revision } from "@/lib/po-revise";
import { LINE_ORDER } from "@/lib/lines";
import { changeSummary } from "@/lib/change-words";
import { mayReceive } from "@/lib/receiving";
import { greeting } from "@/lib/supplier-sites";

/** An order may grow this much beyond what was approved before someone else has to agree. */
export const INCREASE_LIMIT_PCT = 10;

/** Pure. Measured from the approved amount, not the last version, so a string of small increases still counts. */
export function needsApproval(approved: number, after: number): boolean {
  return Math.round(after * 100) > Math.round(approved * (100 + INCREASE_LIMIT_PCT));
}

/** It goes up, and by more than can be agreed without asking. */
const grows = (po: { totalAmount: unknown; approvedTotal: unknown }, after: number) => after > Number(po.totalAmount) && needsApproval(Number(po.approvedTotal ?? po.totalAmount), after);

type Person = { id: string; name: string; role: string };
type Result = { status: number; json: Record<string, unknown> };
const signedIn = { AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] };

const buys = (role: string | undefined) => role === "PROCUREMENT" || role === "ADMIN";

/**
 * Who may agree to a change. For a bigger order (`higher`): an Admin, or someone who approved the original request. For any
 * other change that someone outside Procurement asked for: Procurement or an Admin. Never whoever asked, unless they're the
 * only one there is.
 */
export async function changeApprovers(change: { organizationId: string; requestedById: string; purchaseOrderId: string; totalAfter: unknown }): Promise<{ people: { id: string; name: string; email: string }[]; soleAdmin: boolean; higher: boolean }> {
  const [po, asker] = await Promise.all([
    prisma.purchaseOrder.findUnique({ where: { id: change.purchaseOrderId }, select: { status: true, totalAmount: true, approvedTotal: true, requisition: { select: { approvalSteps: { where: { status: "APPROVED" }, select: { approverId: true } } } } } }),
    prisma.user.findUnique({ where: { id: change.requestedById }, select: { role: true } }),
  ]);
  const higher = buys(asker?.role) || !po || po.status === "DRAFT" || grows(po, Number(change.totalAfter));
  if (!higher) return { people: await prisma.user.findMany({ where: { organizationId: change.organizationId, id: { not: change.requestedById }, role: { in: ["PROCUREMENT", "ADMIN"] }, ...signedIn }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }), soleAdmin: false, higher };
  const ids = (po?.requisition?.approvalSteps ?? []).map(s => s.approverId).filter((x): x is string => !!x);
  const people = await prisma.user.findMany({ where: { organizationId: change.organizationId, id: { not: change.requestedById }, role: { not: "REQUESTOR" }, OR: [{ role: "ADMIN" }, { id: { in: ids } }], ...signedIn }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } });
  if (people.length > 0) return { people, soleAdmin: false, higher };
  const self = await prisma.user.findFirst({ where: { id: change.requestedById, role: "ADMIN" }, select: { id: true, name: true, email: true } });
  return { people: self ? [self] : [], soleAdmin: !!self, higher };
}

type Stored = Omit<Revision, "expectedDelivery"> & { expectedDelivery?: string | null };
const pack = (v: Revision): Stored => ({ ...v, expectedDelivery: v.expectedDelivery === undefined ? undefined : v.expectedDelivery?.toISOString() ?? null });
export const unpack = (j: Prisma.JsonValue): Revision => { const v = j as unknown as Stored; return { ...v, expectedDelivery: v.expectedDelivery === undefined ? undefined : v.expectedDelivery ? new Date(v.expectedDelivery) : null }; };

/**
 * A change order, for an order the supplier already has. Procurement's modest changes go straight to the supplier. Big
 * increases, and anything whoever it was ordered for asks for, wait for approval, leaving the order as it is.
 */
export async function changeOrder(opts: { organizationId: string; actor: Person; poId: string; revision: Revision; reason: string; origin?: string }): Promise<Result> {
  const { organizationId, actor, poId, revision, reason } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { lineItems: { orderBy: LINE_ORDER }, changes: { where: { status: "PENDING" } }, supplier: { select: { name: true } } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (!(await mayReceive(actor, po))) return { status: 403, json: { error: "Only Procurement, an Admin, or whoever this was ordered for can change it" } };
  if (po.changes.length > 0) return { status: 409, json: { error: "A change to this order is already waiting for approval" } };
  const summary = changeSummary(po, revision), own = buys(actor.role);
  let totalAfter = Number(po.totalAmount);
  if (LIVE_ORDER.includes(po.status)) {
    const plan = planRevision(po.lineItems.map(l => ({ id: l.id, description: l.description, pricingType: l.pricingType, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), receivedQty: Number(l.receivedQty) })), Number(po.taxAmount), revision.lineItems);
    if ("error" in plan) return { status: 422, json: { error: plan.error } };
    if (plan.changed.length > 0) totalAfter = plan.totalAmount;
    const higher = plan.changed.length > 0 && grows(po, plan.totalAmount);
    if (summary.length > 0 && (higher || !own)) {
      const { people } = await changeApprovers({ organizationId, requestedById: actor.id, purchaseOrderId: po.id, totalAfter });
      if (people.length === 0) return { status: 422, json: { error: `${higher ? `This is more than ${INCREASE_LIMIT_PCT}% above what was approved, and there's` : "There's"} nobody who can approve it. Ask an Admin to join the workspace first.` } };
      const change = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${po.id} FOR UPDATE`; // two people asking at once ask once
        if (await tx.orderChange.count({ where: { purchaseOrderId: po.id, status: "PENDING" } })) return null;
        return tx.orderChange.create({ data: { organizationId, purchaseOrderId: po.id, revision: pack(revision) as unknown as Prisma.InputJsonValue, totalBefore: po.totalAmount, totalAfter, requestedById: actor.id, reason, summary } });
      });
      if (!change) return { status: 409, json: { error: "A change to this order is already waiting for approval" } };
      await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "SUBMITTED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: `change to ${po.poNumber}`, details: { orderChange: change.id, totalBefore: Number(po.totalAmount), totalAfter, reason } });
      const link = `${publicBaseUrl(opts.origin)}/purchase-orders/${po.id}`, moves = totalAfter !== Number(po.totalAmount);
      await Promise.all(people.filter(p => p.id !== actor.id).map(p => sendEmail({
        to: p.email, subject: higher ? `Approval needed: ${po.poNumber} is going up to ${money(totalAfter, po.currency)}` : `Approval needed: a change to ${po.poNumber}`,
        text: `Hello ${p.name},\n\n${actor.name} wants to change order ${po.poNumber}${po.supplier ? ` with ${po.supplier.name}` : ""}.\n\n${summary.map(x => `• ${x}`).join("\n")}\n\nReason: ${reason}${moves ? `\n\nNow: ${money(Number(po.totalAmount), po.currency)}\nAfter the change: ${money(totalAfter, po.currency)}` : ""}\n\n${higher ? `That's more than ${INCREASE_LIMIT_PCT}% above what was approved, so it needs your agreement. ` : ""}Nothing changes until you decide:\n${link}`,
      }).catch(() => {})));
      return { status: 202, json: { pending: true } };
    }
  }
  const r = await reviseOrder({ organizationId, actor, poId, revision, told: { reason, summary } });
  // Kept with the ones that needed approval, so an order's changes can be read in one place.
  if (r.status === 200) await prisma.orderChange.create({ data: { organizationId, purchaseOrderId: po.id, revision: pack(revision) as unknown as Prisma.InputJsonValue, totalBefore: po.totalAmount, totalAfter, requestedById: actor.id, status: "APPROVED", decidedAt: new Date(), number: (r.json as { changeOrderNumber: number }).changeOrderNumber, reason, summary } }).catch(e => console.error("[change order] sent, but not listed:", e));
  return { status: r.status, json: r.json as Record<string, unknown> };
}

export async function decideChange(opts: { organizationId: string; actor: Person; poId: string; decision: "APPROVE" | "REJECT" | "WITHDRAW"; comment?: string }): Promise<Result> {
  const { organizationId, actor, poId, decision } = opts;
  const change = await prisma.orderChange.findFirst({ where: { purchaseOrderId: poId, organizationId, status: "PENDING" }, include: { purchaseOrder: { select: { poNumber: true, status: true, routingMethod: true, supplier: { select: { name: true } }, lineItems: { select: { lineTotal: true } } } }, requestedBy: { select: { id: true, name: true, email: true } } } });
  if (!change) return { status: 409, json: { error: "This change has already been decided" } };
  let soleAdmin = false, higher = true;
  if (decision === "WITHDRAW") {
    if (!buys(actor.role) && change.requestedById !== actor.id) return { status: 403, json: { error: "Only Procurement, or whoever asked for it, can withdraw this" } };
  } else {
    const who = await changeApprovers(change); soleAdmin = who.soleAdmin; higher = who.higher;
    if (!who.people.some(p => p.id === actor.id)) return { status: 403, json: { error: change.requestedById === actor.id ? change.purchaseOrder.status === "DRAFT" ? "This is your own order, so someone else has to agree to it" : "You asked for this change, so someone else has to approve it" : "You can't approve this change" } };
    if (decision === "REJECT" && (opts.comment ?? "").trim().length < 3) return { status: 422, json: { error: "Please say why you're rejecting it" } };
  }

  const status = decision === "APPROVE" ? "APPROVED" : decision === "REJECT" ? "REJECTED" : "WITHDRAWN";
  const claimed = await prisma.orderChange.updateMany({ where: { id: change.id, status: "PENDING" }, data: { status, decidedById: actor.id, decidedAt: new Date(), comment: opts.comment?.trim() || null } });
  if (claimed.count === 0) return { status: 409, json: { error: "This change has already been decided" } };

  if (change.purchaseOrder.status === "DRAFT" && decision !== "WITHDRAW") return settleHigherOrder({ change, actor, decision, comment: opts.comment?.trim(), soleAdmin });

  if (decision === "APPROVE") {
    // The supplier hears from Procurement, not from whoever needs the goods. Only an agreed increase raises what was approved.
    const r = await reviseOrder({ organizationId, actor: higher ? change.requestedBy : actor, poId, revision: unpack(change.revision), ...(higher && { approvedTotal: Number(change.totalAfter) }), told: { reason: change.reason, summary: change.summary } });
    if (r.status !== 200) { // couldn't be carried out: leave it waiting so it can be tried again
      await prisma.orderChange.update({ where: { id: change.id }, data: { status: "PENDING", decidedById: null, decidedAt: null, comment: null } });
      return { status: r.status, json: r.json as Record<string, unknown> };
    }
    await prisma.orderChange.update({ where: { id: change.id }, data: { number: (r.json as { changeOrderNumber: number }).changeOrderNumber } });
  }
  if (decision !== "WITHDRAW") {
    await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: decision === "APPROVE" ? "APPROVED" : "REJECTED", entity: "PURCHASE_ORDER", entityId: poId, entityLabel: `change to ${change.purchaseOrder.poNumber}`, details: { orderChange: change.id, comment: opts.comment, ...(soleAdmin && { selfApproved: true, note: "No other approver was available" }) } });
    if (change.requestedBy.id !== actor.id) await sendEmail({ to: change.requestedBy.email, subject: `Your change to ${change.purchaseOrder.poNumber} was ${decision === "APPROVE" ? "approved" : "not approved"}`, text: `Hello ${change.requestedBy.name},\n\n${decision === "APPROVE" ? `${actor.name} approved your change to ${change.purchaseOrder.poNumber}, and the supplier has the new version.` : `${actor.name} didn't approve your change to ${change.purchaseOrder.poNumber}, so the order stays as it was.\n\nTheir reason: ${opts.comment}`}` }).catch(() => {});
  } else await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "CANCELLED", entity: "PURCHASE_ORDER", entityId: poId, entityLabel: `change to ${change.purchaseOrder.poNumber}`, details: { orderChange: change.id } });
  return { status: 200, json: { ok: true } };
}

type Decided = { id: string; organizationId: string; purchaseOrderId: string; totalAfter: unknown; requestedBy: { id: string; name: string; email: string }; purchaseOrder: { poNumber: string; routingMethod: string; supplier: { name: string } | null; lineItems: { lineTotal: unknown }[] } };
/** Someone has decided on an unsent order that costs more than was approved. It goes out as it is, or not at all. */
async function settleHigherOrder({ change, actor, decision, comment, soleAdmin }: { change: Decided; actor: Person; decision: "APPROVE" | "REJECT"; comment?: string; soleAdmin: boolean }): Promise<Result> {
  const { organizationId, purchaseOrderId: poId, purchaseOrder: po, requestedBy: buyer } = change, supplier = po.supplier?.name ?? "the supplier";
  const tell = (subject: string, text: string) => (buyer.id === actor.id ? null : sendEmail({ to: buyer.email, subject, text: `Hello ${buyer.name},\n\n${text}` }).catch(() => {}));
  const audit = (action: "APPROVED" | "REJECTED") => logAudit({ organizationId, userId: actor.id, userName: actor.name, action, entity: "PURCHASE_ORDER", entityId: poId, entityLabel: po.poNumber, details: { aboveApproved: true, total: Number(change.totalAfter), comment, ...(soleAdmin && { selfApproved: true, note: "No other approver was available" }) } });

  if (decision === "REJECT") {
    await audit("REJECTED");
    const r = await cancelOrder({ organizationId, actor, poId, reason: `Costs more than was approved. ${actor.name}: ${comment}`.slice(0, 500), skip: buyer.id });
    if (r.status !== 200) return r;
    await tell(`${po.poNumber} was not approved`, `${actor.name} didn't agree to ${po.poNumber}, which costs more than was approved, so it has been cancelled. Nothing was sent to ${supplier}.\n\nTheir reason: ${comment}`);
    return { status: 200, json: { ok: true } };
  }
  const agreed = await prisma.purchaseOrder.updateMany({ where: { id: poId, status: "DRAFT" }, data: { approvedTotal: Number(change.totalAfter) } });
  if (agreed.count === 0) return { status: 409, json: { error: "This order was just changed by someone else. Reload the page" } };
  await audit("APPROVED");
  // An item without a price, or an order the buyer sends themselves, still needs the buyer.
  const ready = po.routingMethod !== "MANUAL" && po.lineItems.every(l => Number(l.lineTotal) > 0);
  const sent = ready ? await sendPurchaseOrder({ poId, organizationId, actorName: buyer.name, actorId: buyer.id }) : null;
  const gone = !!sent && !("error" in sent);
  if (sent && "error" in sent) console.error("[award] agreed order not sent, left as DRAFT:", sent.error);
  await tell(`${po.poNumber} was approved`, `${actor.name} agreed to ${po.poNumber}, ${gone ? `and it has been sent to ${supplier}.` : `but it hasn't gone to ${supplier} yet. Open the order to send it.`}`);
  return { status: 200, json: { ok: true, sent: gone } };
}

const CANCELLABLE = ["DRAFT", "SENT", "ACKNOWLEDGED"];

/** Pure: why this order can't be cancelled, or null if it can. */
export function cancelBlocker(o: { status: string; received: boolean; liveInvoices: number }): string | null {
  if (o.status === "CANCELLED") return "This order is already cancelled";
  if (o.received || o.status === "PARTIALLY_RECEIVED") return "Some of it has already been received. Change the quantities to what you're keeping, or void the receipt if it was recorded by mistake";
  if (!CANCELLABLE.includes(o.status)) return "This order is finished, so it can't be cancelled";
  if (o.liveInvoices > 0) return "It has an invoice against it. Reject the invoice first";
  return null;
}

/** Cancels an order nothing has arrived on, and tells the supplier. If they should be told and can't be, it isn't cancelled. */
export async function cancelOrder(opts: { organizationId: string; actor: { id?: string; name: string }; poId: string; reason: string; /** Hears about it another way. */ skip?: string }): Promise<Result> {
  const { organizationId, actor, poId, reason } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { supplier: { select: { name: true, contactName: true, contactEmail: true } }, site: { select: { contactName: true, contactEmail: true } }, organization: { select: { name: true } }, lineItems: { select: { receivedQty: true } }, createdBy: { select: { id: true, name: true, email: true } }, requisition: { select: { id: true, requisitionNumber: true, title: true, requestor: { select: { id: true, name: true, email: true } } } }, invoices: { where: { status: { not: "REJECTED" } }, select: { id: true } } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  const no = cancelBlocker({ status: po.status, received: po.lineItems.some(l => Number(l.receivedQty) > 0), liveInvoices: po.invoices.length });
  if (no) return { status: 422, json: { error: no } };

  // Claimed in one step against what's true now, so it can't cross with a delivery or invoice being recorded.
  const claimed = await prisma.purchaseOrder.updateMany({ where: { id: po.id, status: po.status, lineItems: { none: { receivedQty: { gt: 0 } } }, invoices: { none: { status: { not: "REJECTED" } } } }, data: { status: "CANCELLED", cancelReason: reason } });
  if (claimed.count === 0) return { status: 409, json: { error: "This order was updated by someone else just now. Reload the page and try again." } };

  const email = po.supplierEmail ?? po.site?.contactEmail ?? po.supplier?.contactEmail, wasSent = po.status !== "DRAFT";
  let note: string | null = null;
  if (wasSent) {
    const sent = email ? await sendEmail({ to: email, subject: `Cancelled: purchase order ${po.poNumber} from ${po.organization.name}`, text: `Dear ${greeting(po.supplier, po.site)},\n\n${po.organization.name} has cancelled purchase order ${po.poNumber}. Please don't deliver or invoice against it.\n\nReason: ${reason}\n\nRegards,\n${actor.id ? `${actor.name}\n` : ""}${po.organization.name}` }).catch(e => ({ sent: false as const, reason: String(e) })) : { sent: false as const, reason: "no email address" };
    if (sent.sent === false) {
      // An order sent from here must be cancelled from here. One sent outside the platform is theirs to cancel the same way.
      if (po.routingMethod !== "MANUAL") {
        await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: po.status, cancelReason: null } });
        return { status: 502, json: { error: email ? `The order wasn't cancelled, because the supplier couldn't be told (${sent.reason}).` : "The order wasn't cancelled, because there's no email address to tell the supplier. Add one to the supplier first." } };
      }
      note = "The supplier hasn't been told, because this order was sent outside the platform. Please let them know.";
      await prisma.purchaseOrder.update({ where: { id: po.id }, data: { cancelReason: `${reason}. ${po.supplier?.name ?? "The supplier"} hasn't been told, so please let them know.` } });
    }
  }
  await prisma.orderChange.updateMany({ where: { purchaseOrderId: po.id, status: "PENDING" }, data: { status: "WITHDRAWN", decidedById: actor.id ?? null, decidedAt: new Date(), comment: "The order was cancelled" } });
  // An order still waiting for approval takes its request with it, so nobody is asked about something that won't happen.
  if (po.requisition) {
    const withdrawn = await prisma.requisition.updateMany({ where: { id: po.requisition.id, status: { in: [...IN_APPROVAL] } }, data: { status: "CANCELLED" } });
    if (withdrawn.count) await prisma.approvalStep.updateMany({ where: { requisitionId: po.requisition.id, status: "PENDING" }, data: { status: "SKIPPED" } });
  }
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "CANCELLED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { reason, supplierTold: wasSent && !note } });
  const asker = po.requisition?.requestor;
  if (asker && asker.id !== actor.id) await sendEmail({ to: asker.email, subject: `Order cancelled: ${po.requisition!.title}`, text: `Hello ${asker.name},\n\n${actor.id ? actor.name : "Another system"} cancelled the order for "${po.requisition!.title}" (${po.requisition!.requisitionNumber}).\n\nReason: ${reason}\n\nIf you still need it, open the request and raise it again.` }).catch(() => {});
  // Whoever placed it hears too, if that was someone else.
  if (![actor.id, asker?.id, opts.skip].includes(po.createdBy.id)) await sendEmail({ to: po.createdBy.email, subject: `Order cancelled: ${po.poNumber}`, text: `Hello ${po.createdBy.name},\n\n${actor.id ? actor.name : "Another system"} cancelled ${po.poNumber}${po.supplier ? ` with ${po.supplier.name}` : ""}.\n\nReason: ${reason}${wasSent ? `\n\n${note ?? "The supplier has been told."}` : ""}` }).catch(() => {});
  return { status: 200, json: { ok: true, note } };
}
