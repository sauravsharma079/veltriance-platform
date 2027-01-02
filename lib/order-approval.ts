import { partQuoted } from "@/lib/part-quotes";
import { IN_APPROVAL } from "@/lib/requisition-status";

// Whether an unsent order may go out. No database, so pages can use it too.

/** Kept beside the answers on the request behind an order Procurement wrote directly. Never shown. */
export const DIRECT_ORDER = "_directOrder";
export const isDirect = (answers: unknown): boolean => !!(answers as Record<string, unknown> | null | undefined)?.[DIRECT_ORDER];

type Order = {
  totalAmount: unknown; currency: string; approvedTotal: unknown; /** Those still waiting. */ changes: { id: string }[];
  requisition: { status: string; requisitionNumber: string; totalAmount: unknown; currency: string; customFieldAnswers: unknown } | null;
};
/** What has to be loaded with an order to know this. */
export const WITH_APPROVAL = {
  totalAmount: true, currency: true, approvedTotal: true, changes: { where: { status: "PENDING" }, select: { id: true }, take: 1 },
  requisition: { select: { id: true, title: true, status: true, requisitionNumber: true, totalAmount: true, currency: true, customFieldAnswers: true, requireContract: true } },
} as const;

/** What an order may come to. When only part of a request went out for quotes, each order has its own share of what was approved. */
export const agreedFor = (o: { approvedTotal?: unknown; requisition: { totalAmount: unknown; customFieldAnswers?: unknown } | null }): number => {
  const share = o.requisition && partQuoted(o.requisition.customFieldAnswers) !== null && o.approvedTotal != null;
  return Number(share ? o.approvedTotal : o.requisition?.totalAmount ?? 0);
};
/** It costs more than its request was approved for, or is in another currency, so that approval doesn't cover it. */
export function isOver(o: Pick<Order, "totalAmount" | "currency" | "requisition"> & { approvedTotal?: unknown }): boolean {
  const r = o.requisition;
  return !!r && !isDirect(r.customFieldAnswers) && (o.currency !== r.currency || Math.round(Number(o.totalAmount) * 100) > Math.round(agreedFor(o) * 100) + 1);
}

/** given: it can be sent. needed: nobody has been asked. waiting: they have. refused: they said no, or it was withdrawn. */
export type OrderApproval = "given" | "needed" | "waiting" | "refused";
export function approvalOf(o: Order): OrderApproval {
  if (!o.requisition) return "needed";
  if ((IN_APPROVAL as readonly string[]).includes(o.requisition.status)) return "waiting";
  if (o.requisition.status !== "APPROVED" && o.requisition.status !== "PO_CREATED") return "refused";
  // Someone has since agreed to this very total.
  if (!isOver(o) || (o.approvedTotal !== null && Number(o.approvedTotal) >= Number(o.totalAmount))) return "given";
  return o.changes.length > 0 ? "waiting" : "needed";
}
/** Nobody has said what it costs: its request was approved without a price. Sent like this, it would promise the supplier nothing. */
export const hasNoPrice = (o: { totalAmount?: unknown }): boolean => o.totalAmount != null && Math.round(Number(o.totalAmount) * 100) <= 0;
/** Whether the buyer can fill in missing prices. Never on an order whose exact total was approved, which a new price would get around. */
export const canPrice = (o: Order): boolean => !o.requisition || (approvalOf(o) === "given" && !isDirect(o.requisition.customFieldAnswers));
export function sendBlocker(o: Order): string | null {
  const over = isOver(o), number = o.requisition?.requisitionNumber;
  switch (approvalOf(o)) {
    case "needed": return over ? `This order costs more than ${number} was approved for. Open it and ask for approval first` : "Nobody has approved this order yet. Open it and ask for approval first";
    case "waiting": return over ? `This order costs more than ${number} was approved for, and someone is still deciding whether to agree` : `This order is waiting for approval in ${number}. It can go out once that's approved`;
    case "refused": return `${number} wasn't approved, so this order can't be sent`;
    default: return hasNoPrice(o) ? "This order has no price yet. Open it and add the price first" : null;
  }
}
