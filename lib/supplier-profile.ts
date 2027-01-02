import { monthly, periodStart, shares, type Share } from "@/lib/dashboard-numbers";

// How working with one supplier has gone, from its orders and invoices. Pure, so every figure on its page can be tested.

const DAY = 86_400_000;
export type OrderLine = { at: Date; amount: number; status: string; due: Date | null; arrived: Date | null; category: string | null };
export type InvoiceLine = { amount: number; at: Date; due: Date | null; paid: Date | null; status: string; overridden: boolean };
/** A share of something, with how many it was counted from. */
export type Rate = { pct: number; of: number };
export type Performance = {
  months: { label: string; value: number }[]; /** The last 12 months, and the 12 before. */ year: number; before: number; orders: number; average: number | null;
  open: { count: number; value: number; late: number }; onTime: Rate | null; clean: Rate | null; toPay: { count: number; value: number; overdue: number }; /** From the invoice's date to being paid, the middle one. */ payDays: number | null; categories: Share[];
};
const LIVE = ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"], ACCEPTED = ["MATCHED", "APPROVED", "PAID"];
const total = (rows: { amount: number }[]) => rows.reduce((n, r) => n + r.amount, 0);
const rate = (good: number, of: number): Rate | null => (of ? { pct: Math.round((good / of) * 100), of } : null);

/** `orders` are the ones that reached the supplier. Amounts are already in one currency. */
export function performance(orders: OrderLine[], invoices: InvoiceLine[], now = new Date()): Performance {
  const from = periodStart(12, now), back = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()), start = periodStart(24, now);
  const year = orders.filter(o => o.at >= from && o.at <= now), live = orders.filter(o => LIVE.includes(o.status));
  // The same rule as Analytics: a day's grace, and only orders that had a date and have arrived.
  const landed = orders.filter(o => o.due && o.arrived), judged = invoices.filter(i => i.status !== "REJECTED" && i.status !== "RECEIVED"), owed = invoices.filter(i => i.status === "APPROVED" || i.status === "MATCHED" || i.status === "EXCEPTION" || i.status === "RECEIVED");
  const paid = invoices.filter(i => i.paid).map(i => Math.max(0, (i.paid!.getTime() - i.at.getTime()) / DAY)).sort((a, b) => a - b), mid = Math.floor(paid.length / 2);
  return {
    months: monthly([], orders, 12, now).map(m => ({ label: m.label, value: m.ordered })), year: total(year), before: total(orders.filter(o => o.at >= start && o.at <= back)), orders: year.length, average: year.length ? total(year) / year.length : null,
    open: { count: live.length, value: total(live), late: live.filter(o => o.due && o.due.getTime() + DAY < now.getTime()).length },
    onTime: rate(landed.filter(o => o.arrived!.getTime() <= o.due!.getTime() + DAY).length, landed.length), clean: rate(judged.filter(i => ACCEPTED.includes(i.status) && !i.overridden).length, judged.length),
    toPay: { count: owed.length, value: total(owed), overdue: owed.filter(i => i.due && i.due < now).length },
    payDays: paid.length ? Math.round(paid.length % 2 ? paid[mid] : (paid[mid - 1] + paid[mid]) / 2) : null, categories: shares(year.map(o => ({ name: o.category?.trim() || "No category", amount: o.amount })), 5),
  };
}

/** "24% more than the 12 months before", or null when there was nothing to compare with. */
export function changeWords(year: number, before: number): string | null {
  if (before <= 0) return null;
  const p = Math.round(((year - before) / before) * 100);
  if (p > 200) return `${Math.round(year / before)} times the year before`;
  return p === 0 ? "the same as the year before" : `${Math.abs(p)}% ${p > 0 ? "more" : "less"} than the year before`;
}
/** Two letters that stand for a company: "Nova Systems Pvt Ltd" is NS. */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(w => w && !/^(pvt|private|ltd|limited|inc|llc|llp|gmbh|co|corp|plc|the|and|of)$/i.test(w));
  return ((words[0]?.[0] ?? name.trim()[0] ?? "?") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase();
}
