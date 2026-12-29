import type { Tone } from "@/lib/requisition-status";
import type { JourneyItem } from "@/lib/requisition-journey";
import { ago, day } from "@/lib/format";

// What an invoice's state means and what happens next. No database, so it can be shown anywhere and tested on its own.

export const INVOICE_STATUS: Record<string, { label: string; tone: Tone }> = {
  RECEIVED: { label: "Being checked", tone: "quiet" }, MATCHED: { label: "To approve", tone: "waiting" }, EXCEPTION: { label: "Doesn't match", tone: "bad" },
  APPROVED: { label: "To pay", tone: "waiting" }, PAID: { label: "Paid", tone: "good" }, REJECTED: { label: "Rejected", tone: "quiet" },
};
export const UNDECIDED = ["RECEIVED", "MATCHED", "EXCEPTION"];

/** The original can be added at any time unless the invoice was rejected, but only swapped while nobody has decided on it. */
export const mayAttach = (i: { status: string; hasFile: boolean }) => (i.hasFile ? UNDECIDED.includes(i.status) : i.status !== "REJECTED");

const DAY = 86_400_000;

/** "Net 30", "30 days", "Due on receipt": a due date when the invoice doesn't give one. Null when the terms don't say. */
export function dueFromTerms(invoiceDate: Date, terms: string | null | undefined): Date | null {
  const t = (terms ?? "").toLowerCase();
  if (/on receipt|immediate/.test(t)) return invoiceDate;
  const m = t.match(/\bnet\s*-?\s*(\d{1,3})\b/) ?? t.match(/^\s*(\d{1,3})\s*days?\s*$/);
  return m && Number(m[1]) <= 365 ? new Date(invoiceDate.getTime() + Number(m[1]) * DAY) : null;
}

/** Whole days past the due date, for an invoice that hasn't been paid or rejected. */
export function daysOverdue(i: { status: string; dueDate: Date | null }, now = new Date()): number {
  if (!i.dueDate || i.status === "PAID" || i.status === "REJECTED") return 0;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), due = Date.UTC(i.dueDate.getUTCFullYear(), i.dueDate.getUTCMonth(), i.dueDate.getUTCDate());
  return Math.max(0, Math.round((today - due) / DAY));
}

type Shown = {
  status: string; source: string; createdAt: Date; createdBy: { name: string }; supplier: { name: string }; dueDate: Date | null;
  approvedAt: Date | null; approvedBy: string | null; overridden: boolean; paidAt: Date | null; paymentReference: string | null; rejectionReason: string | null; problems: number;
};

export function invoiceHeadline(i: Shown): string {
  switch (i.status) {
    case "MATCHED": return "It matches the order and what was delivered. Someone needs to approve it";
    case "EXCEPTION": return i.problems === 1 ? "On hold: one thing doesn't match" : `On hold: ${i.problems} things don't match`;
    case "APPROVED": return i.approvedBy ? `Approved by ${i.approvedBy}. Ready to pay` : "Everything matched, so it was approved automatically. Ready to pay";
    case "PAID": return `Paid${i.paidAt ? ` on ${day(i.paidAt)}` : ""}${i.paymentReference ? `, reference ${i.paymentReference}` : ""}`;
    case "REJECTED": return `Rejected${i.rejectionReason ? `: ${i.rejectionReason}` : ""}`;
    default: return "Being checked against the order and the delivery";
  }
}

export function invoiceJourney(i: Shown, now = new Date()): JourneyItem[] {
  const out: JourneyItem[] = [{ key: "in", state: "done", title: "Received", detail: i.source === "SUPPLIER" ? `Sent by ${i.supplier.name}, ${ago(i.createdAt, now)}` : `Entered by ${i.createdBy.name}, ${ago(i.createdAt, now)}` }];
  if (i.status === "REJECTED") return [...out, { key: "rejected", state: "stopped", title: "Rejected" }];
  const cleared = i.status === "APPROVED" || i.status === "PAID", held = i.status === "EXCEPTION";
  out.push({ key: "check", state: held || i.status === "RECEIVED" ? "now" : "done", title: "Checked", detail: held ? "Doesn't match yet" : i.overridden ? "Accepted by an Admin despite not matching" : i.status === "RECEIVED" ? undefined : "Matches the order and the delivery" });
  out.push({ key: "ok", state: cleared ? "done" : i.status === "MATCHED" ? "now" : "next", title: "Approved", detail: cleared ? `${i.approvedBy ?? "Automatically"}${i.approvedAt ? `, ${ago(i.approvedAt, now)}` : ""}` : undefined });
  const late = daysOverdue(i, now);
  out.push({ key: "paid", state: i.status === "PAID" ? "done" : cleared ? "now" : "next", title: "Paid", detail: i.status === "PAID" ? (i.paidAt ? day(i.paidAt) : undefined) : late ? `${late} day${late === 1 ? "" : "s"} overdue` : i.dueDate ? `Due ${day(i.dueDate)}` : undefined });
  return out;
}
