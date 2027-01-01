import { ago, day } from "@/lib/format";
import { kindOf } from "@/lib/lines";
import { approvalOf, hasNoPrice, isOver } from "@/lib/order-approval";
import type { JourneyItem } from "@/lib/requisition-journey";
import { withSite } from "@/lib/supplier-sites";

type Order = {
  status: string; createdAt: Date; issuedAt: Date | null; acknowledgedAt: Date | null; expectedDelivery: Date | null; changeOrderNumber: number;
  /** Left out, it's taken as approved. */
  requisition?: ({ id: string } & NonNullable<Parameters<typeof approvalOf>[0]["requisition"]>) | null;
  totalAmount?: unknown; currency?: string; approvedTotal?: unknown; changes?: { id: string }[];
  createdBy: { name: string }; supplier: { name: string; status?: string } | null; site?: { name: string } | null;
  receipts: { id: string; receiptNumber: string; receivedAt: Date; receivedBy: { name: string }; rejected: number }[];
  invoices: { status: string }[];
  lineItems?: { itemType: string }[];
  /** It has to wait for a signed contract. */ unsigned?: boolean;
};
/** Goods arrive, and work gets done. An order with both talks about delivery, which covers them. */
const isWork = (o: Order) => !!o.lineItems?.length && kindOf(o.lineItems) === "services";
const LATE = 86_400_000;
export const daysLate = (o: { status: string; expectedDelivery: Date | null }, now = new Date()) =>
  o.expectedDelivery && ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(o.status) && now.getTime() - o.expectedDelivery.getTime() > LATE ? Math.floor((now.getTime() - o.expectedDelivery.getTime()) / LATE) : 0;

const whole = (o: Order) => ({ totalAmount: o.totalAmount, currency: o.currency ?? "", approvedTotal: o.approvedTotal ?? null, changes: o.changes ?? [], requisition: o.requisition ?? null });
const approval = (o: Order) => (o.requisition === undefined ? "given" : approvalOf(whole(o)));

export function orderHeadline(o: Order, now = new Date()): string {
  const who = o.supplier ? withSite(o.supplier.name, o.site) : "the supplier", late = daysLate(o, now);
  const overdue = late ? `. ${isWork(o) ? "The work" : "Delivery"} is ${late} day${late === 1 ? "" : "s"} late` : "";
  switch (o.status) {
    case "DRAFT": if (approval(o) === "waiting") return `Waiting for approval${o.supplier ? ` before it goes to ${who}` : ""}`;
      if (approval(o) === "needed") return isOver(whole(o)) ? "Costs more than was approved, so it can't be sent yet" : "Nobody has approved this yet";
      if (hasNoPrice(o)) return "Needs a price before it can be sent";
      return o.supplier?.status === "PENDING_APPROVAL" ? `Waiting for ${who} to be approved as a supplier` : o.supplier && o.unsigned ? `Waiting for the contract with ${who} to be signed` : o.supplier ? `Ready to send to ${who}` : "Choose a supplier, then send it";
    case "SENT": return `Sent to ${who}, waiting for them to confirm${overdue}`;
    case "ACKNOWLEDGED": return `${who} confirmed it${overdue || (o.expectedDelivery ? `. Due ${day(o.expectedDelivery)}` : "")}`;
    case "PARTIALLY_RECEIVED": return `${isWork(o) ? `${who} has done part of the work` : o.lineItems && kindOf(o.lineItems) === "both" ? `Part of it is delivered by ${who}` : `Some of it has arrived from ${who}`}${overdue}`;
    case "RECEIVED": return isWork(o) ? "The work is done" : o.lineItems && kindOf(o.lineItems) === "both" ? "Everything is delivered" : "Everything has arrived";
    case "CLOSED": return "Finished";
    case "CANCELLED": return "Cancelled";
    default: return "";
  }
}

export function orderJourney(o: Order, invoicing: boolean, now = new Date()): JourneyItem[] {
  const sent = o.status !== "DRAFT" && !(o.status === "CANCELLED" && !o.issuedAt), delivered = o.status === "RECEIVED" || o.status === "CLOSED";
  const out: JourneyItem[] = [{ key: "raised", state: "done", title: "Raised", detail: `${o.createdBy.name}, ${ago(o.createdAt, now)}` }];
  if (sent) out.push({ key: "sent", state: "done", title: o.changeOrderNumber > 0 ? `Sent, change ${o.changeOrderNumber}` : "Sent to supplier", detail: o.issuedAt ? ago(o.issuedAt, now) : undefined });
  if (o.status === "CANCELLED") return [...out, { key: "cancelled", state: "stopped", title: "Cancelled" }];
  const ok = approval(o), over = isOver(whole(o));
  if (!sent && ok !== "given") out.push({ key: "approved", state: ok === "refused" ? "stopped" : "now", title: "Approval", detail: over && ok !== "refused" ? `Costs more than ${o.requisition!.requisitionNumber} was approved for${ok === "needed" ? ". Nobody has been asked yet" : ""}` : ok === "waiting" ? `Being decided in ${o.requisition!.requisitionNumber}` : ok === "needed" ? "Nobody has been asked yet" : "Not approved", ...(o.requisition && !over && { href: `/dashboard/requisitions/${o.requisition.id}` }) });
  if (!sent) out.push({ key: "sent", state: ok === "given" ? "now" : "next", title: "Send to supplier", detail: hasNoPrice(o) ? "It has no price yet" : !o.supplier ? "No supplier chosen yet" : o.supplier.status === "PENDING_APPROVAL" ? `${o.supplier.name} is still being onboarded` : o.unsigned ? "Goes out by itself once the contract is signed" : undefined });

  const confirmed = !!o.acknowledgedAt && o.status !== "SENT";
  // A supplier who simply delivers has confirmed by doing so; don't leave a gap that looks like a problem.
  if (confirmed || !(delivered || o.receipts.length > 0)) out.push({ key: "confirmed", state: confirmed ? "done" : sent ? "now" : "next", title: "Confirmed by supplier", detail: confirmed ? ago(o.acknowledgedAt!, now) : undefined });

  const late = daysLate(o, now);
  out.push({
    key: "delivered", title: isWork(o) ? "Work done" : "Delivered", state: delivered ? "done" : confirmed || o.receipts.length > 0 ? "now" : "next",
    detail: [...[...o.receipts].reverse().map(r => `${r.receiptNumber}: ${r.receivedBy.name}, ${ago(r.receivedAt, now)}${r.rejected ? `, ${r.rejected} rejected` : ""}`), ...(delivered ? [] : [late ? `${late} day${late === 1 ? "" : "s"} late` : o.expectedDelivery ? `Due ${day(o.expectedDelivery)}` : ""])].filter(Boolean).join(". ") || undefined,
  });
  if (invoicing) {
    const live = o.invoices.filter(i => i.status !== "REJECTED"), paid = live.filter(i => i.status === "PAID").length;
    const all = delivered && live.length > 0 && paid === live.length;
    out.push({ key: "paid", title: "Paid", state: all ? "done" : live.length > 0 ? "now" : "next", detail: live.length === 0 ? undefined : all ? undefined : `${live.length} invoice${live.length === 1 ? "" : "s"} received, ${paid} paid` });
  }
  return out;
}
