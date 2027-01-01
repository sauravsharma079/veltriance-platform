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
import { greeting } from "@/lib/supplier-sites";

/** An order may grow this much beyond what was approved before someone else has to agree. */
export const INCREASE_LIMIT_PCT = 10;

/** Pure. Measured from the approved amount, not the last version, so a string of small increases still counts. */
export function needsApproval(approved: number, after: number): boolean {
  return Math.round(after * 100) > Math.round(approved * (100 + INCREASE_LIMIT_PCT));
}

type Person = { id: string; name: string; role: string };
type Result = { status: number; json: Record<string, unknown> };
const signedIn = { AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] };

/** Who may agree to a bigger order: an Admin, or someone who approved the original request. Never whoever asked, unless they're the only one there is. */
export async function changeApprovers(change: { organizationId: string; requestedById: string; purchaseOrderId: string }): Promise<{ people: { id: string; name: string; email: string }[]; soleAdmin: boolean }> {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: change.purchaseOrderId }, select: { requisition: { select: { approvalSteps: { where: { status: "APPROVED" }, select: { approverId: true } } } } } });
  const ids = (po?.requisition?.approvalSteps ?? []).map(s => s.approverId).filter((x): x is string => !!x);
  const people = await prisma.user.findMany({ where: { organizationId: change.organizationId, id: { not: change.requestedById }, role: { not: "REQUESTOR" }, OR: [{ role: "ADMIN" }, { id: { in: ids } }], ...signedIn }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } });
  if (people.length > 0) return { people, soleAdmin: false };
  const self = await prisma.user.findFirst({ where: { id: change.requestedById, role: "ADMIN" }, select: { id: true, name: true, email: true } });
  return { people: self ? [self] : [], soleAdmin: !!self };
}

type Stored = Omit<Revision, "expectedDelivery"> & { expectedDelivery?: string | null };
const pack = (v: Revision): Stored => ({ ...v, expectedDelivery: v.expectedDelivery === undefined ? undefined : v.expectedDelivery?.toISOString() ?? null });
export const unpack = (j: Prisma.JsonValue): Revision => { const v = j as unknown as Stored; return { ...v, expectedDelivery: v.expectedDelivery === undefined ? undefined : v.expectedDelivery ? new Date(v.expectedDelivery) : null }; };

/** A buyer changes a sent order. Modest changes go straight to the supplier; big increases wait for approval, leaving the order as it is. */
export async function changeOrder(opts: { organizationId: string; actor: Person; poId: string; revision: Revision; origin?: string }): Promise<Result> {
  const { organizationId, actor, poId, revision } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { lineItems: { orderBy: LINE_ORDER }, changes: { where: { status: "PENDING" } }, supplier: { select: { name: true } } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (po.changes.length > 0) return { status: 409, json: { error: "A change to this order is already waiting for approval" } };
  if (LIVE_ORDER.includes(po.status)) {
    const plan = planRevision(po.lineItems.map(l => ({ id: l.id, description: l.description, pricingType: l.pricingType, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), receivedQty: Number(l.receivedQty) })), Number(po.taxAmount), revision.lineItems);
    if ("error" in plan) return { status: 422, json: { error: plan.error } };
    if (plan.changed.length > 0 && plan.totalAmount > Number(po.totalAmount) && needsApproval(Number(po.approvedTotal ?? po.totalAmount), plan.totalAmount)) {
      const { people } = await changeApprovers({ organizationId, requestedById: actor.id, purchaseOrderId: po.id });
      if (people.length === 0) return { status: 422, json: { error: `This is more than ${INCREASE_LIMIT_PCT}% above what was approved, and there's nobody who can approve it. Ask an Admin to join the workspace first.` } };
      const change = await prisma.orderChange.create({ data: { organizationId, purchaseOrderId: po.id, revision: pack(revision) as unknown as Prisma.InputJsonValue, totalBefore: po.totalAmount, totalAfter: plan.totalAmount, requestedById: actor.id } });
      await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "SUBMITTED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: `change to ${po.poNumber}`, details: { orderChange: change.id, totalBefore: Number(po.totalAmount), totalAfter: plan.totalAmount } });
      const link = `${publicBaseUrl(opts.origin)}/dashboard/purchase-orders/${po.id}`;
      await Promise.all(people.filter(p => p.id !== actor.id).map(p => sendEmail({ to: p.email, subject: `Approval needed: ${po.poNumber} is going up to ${money(plan.totalAmount, po.currency)}`, text: `Hello ${p.name},\n\n${actor.name} wants to change order ${po.poNumber}${po.supplier ? ` with ${po.supplier.name}` : ""}.\n\nNow: ${money(Number(po.totalAmount), po.currency)}\nAfter the change: ${money(plan.totalAmount, po.currency)}\n\nThat's more than ${INCREASE_LIMIT_PCT}% above what was approved, so it needs your agreement. Nothing changes until you decide:\n${link}` }).catch(() => {})));
      return { status: 202, json: { pending: true } };
    }
  }
  const r = await reviseOrder({ organizationId, actor, poId, revision });
  return { status: r.status, json: r.json as Record<string, unknown> };
}

export async function decideChange(opts: { organizationId: string; actor: Person; poId: string; decision: "APPROVE" | "REJECT" | "WITHDRAW"; comment?: string }): Promise<Result> {
  const { organizationId, actor, poId, decision } = opts;
  const change = await prisma.orderChange.findFirst({ where: { purchaseOrderId: poId, organizationId, status: "PENDING" }, include: { purchaseOrder: { select: { poNumber: true, status: true, routingMethod: true, supplier: { select: { name: true } }, lineItems: { select: { lineTotal: true } } } }, requestedBy: { select: { id: true, name: true, email: true } } } });
  if (!change) return { status: 409, json: { error: "This change has already been decided" } };
  let soleAdmin = false;
  if (decision === "WITHDRAW") {
    if (actor.role !== "PROCUREMENT" && actor.role !== "ADMIN") return { status: 403, json: { error: "Only the buying team can withdraw this" } };
  } else {
    const who = await changeApprovers(change); soleAdmin = who.soleAdmin;
    if (!who.people.some(p => p.id === actor.id)) return { status: 403, json: { error: change.requestedById === actor.id ? change.purchaseOrder.status === "DRAFT" ? "This is your own order, so someone else has to agree to it" : "You asked for this change, so someone else has to approve it" : "You can't approve this change" } };
    if (decision === "REJECT" && (opts.comment ?? "").trim().length < 3) return { status: 422, json: { error: "Please say why you're rejecting it" } };
  }

  const status = decision === "APPROVE" ? "APPROVED" : decision === "REJECT" ? "REJECTED" : "WITHDRAWN";
  const claimed = await prisma.orderChange.updateMany({ where: { id: change.id, status: "PENDING" }, data: { status, decidedById: actor.id, decidedAt: new Date(), comment: opts.comment?.trim() || null } });
  if (claimed.count === 0) return { status: 409, json: { error: "This change has already been decided" } };

  if (change.purchaseOrder.status === "DRAFT" && decision !== "WITHDRAW") return settleHigherOrder({ change, actor, decision, comment: opts.comment?.trim(), soleAdmin });

  if (decision === "APPROVE") {
    const r = await reviseOrder({ organizationId, actor: change.requestedBy, poId, revision: unpack(change.revision), approvedTotal: Number(change.totalAfter) });
    if (r.status !== 200) { // couldn't be carried out: leave it waiting so it can be tried again
      await prisma.orderChange.update({ where: { id: change.id }, data: { status: "PENDING", decidedById: null, decidedAt: null, comment: null } });
      return { status: r.status, json: r.json as Record<string, unknown> };
    }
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
    const r = await cancelOrder({ organizationId, actor, poId, reason: `Costs more than was approved. ${actor.name}: ${comment}`.slice(0, 500) });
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
  if (o.received || o.status === "PARTIALLY_RECEIVED") return "Some of it has already arrived. Change the quantities to what you're keeping instead";
  if (!CANCELLABLE.includes(o.status)) return "This order is finished, so it can't be cancelled";
  if (o.liveInvoices > 0) return "It has an invoice against it. Reject the invoice first";
  return null;
}

/** Cancels an order nothing has arrived on, and tells the supplier. If they should be told and can't be, it isn't cancelled. */
export async function cancelOrder(opts: { organizationId: string; actor: { id?: string; name: string }; poId: string; reason: string }): Promise<Result> {
  const { organizationId, actor, poId, reason } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { supplier: { select: { name: true, contactName: true, contactEmail: true } }, site: { select: { contactName: true, contactEmail: true } }, organization: { select: { name: true } }, lineItems: { select: { receivedQty: true } }, requisition: { select: { id: true, requisitionNumber: true, title: true, requestor: { select: { id: true, name: true, email: true } } } }, invoices: { where: { status: { not: "REJECTED" } }, select: { id: true } } } });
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
  return { status: 200, json: { ok: true, note } };
}
