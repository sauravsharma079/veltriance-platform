import type { Tone } from "@/lib/requisition-status";

// What a receipt says, and who may void one. No database here, so pages and tests can use it too.

type Receipt = { complete: boolean; voidedAt: Date | string | null };
export type ReceiptState = "FULL" | "PARTIAL" | "VOIDED";
export const stateOf = (r: Receipt): ReceiptState => (r.voidedAt ? "VOIDED" : r.complete ? "FULL" : "PARTIAL");
export const RECEIPT_STATUS: Record<ReceiptState, { label: string; tone: Tone }> = {
  FULL: { label: "Fully received", tone: "good" }, PARTIAL: { label: "Partially received", tone: "waiting" }, VOIDED: { label: "Voided", tone: "bad" },
};
/** How much of an order has come, in the same words as its receipts. */
export const ARRIVED: Record<string, { label: string; tone: Tone }> = {
  SENT: { label: "Not received yet", tone: "quiet" }, ACKNOWLEDGED: { label: "Not received yet", tone: "quiet" }, PARTIALLY_RECEIVED: RECEIPT_STATUS.PARTIAL, RECEIVED: RECEIPT_STATUS.FULL, CLOSED: RECEIPT_STATUS.FULL,
};

/** Why this person can't void it, or null if they can. `who`: someone else could. */
export function canVoid(r: { voidedAt: Date | string | null; orderStatus: string; receivedById: string }, me: { id: string; role: string }): { why: string; who?: boolean } | null {
  if (r.voidedAt) return { why: "This receipt is already voided" };
  if (me.role !== "ADMIN" && me.role !== "PROCUREMENT" && r.receivedById !== me.id) return { why: "Only Procurement, an Admin, or whoever recorded it can void a receipt", who: true };
  if (r.orderStatus === "CLOSED") return { why: "This order is closed, so its receipts can't be changed" };
  if (r.orderStatus === "CANCELLED") return { why: "This order was cancelled, so there's nothing to void" };
  return null;
}

/** The invoices, already approved for payment, that bill more than has been received on these lines. Pure. */
export function tooMuchBilled(lines: { id: string; received: number }[], invoices: { number: string; lines: { poLineId: string | null; quantity: number }[] }[], tolerancePct: number, touched: string[]): string[] {
  const short = lines.filter(l => touched.includes(l.id) && invoices.reduce((n, i) => n + i.lines.reduce((m, x) => m + (x.poLineId === l.id ? x.quantity : 0), 0), 0) > l.received * (1 + tolerancePct / 100) + 1e-9).map(l => l.id);
  return invoices.filter(i => i.lines.some(l => l.poLineId && short.includes(l.poLineId))).map(i => i.number);
}
