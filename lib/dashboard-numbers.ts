import { moneyShort } from "@/lib/format";

// The arithmetic and the sentences behind the dashboard. Pure, so every figure and claim on it can be tested.
// A sentence is only written when the records support it; there is no filler for a quiet month.

const DAY = 86_400_000;
export const PERIODS = [3, 6, 12] as const;
export type Period = (typeof PERIODS)[number];
export const readPeriod = (v: unknown): Period => PERIODS.find(p => String(p) === v) ?? 6;

export type Dated = { amount: number; at: Date };
export type Month = { label: string; year: number; asked: number; ordered: number };
export type Share = { name: string; value: number; pct: number; href?: string };

const total = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0);
export const periodStart = (months: number, now: Date) => new Date(now.getFullYear(), now.getMonth() - months + 1, 1);

/** Requested and ordered value for each of the last `count` calendar months, oldest first. */
export function monthly(asked: Dated[], ordered: Dated[], count: number, now: Date): Month[] {
  return Array.from({ length: count }, (_, i) => {
    const from = new Date(now.getFullYear(), now.getMonth() - count + 1 + i, 1), to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
    const within = (r: Dated) => r.at >= from && r.at < to;
    return { label: from.toLocaleString("en-GB", { month: "short" }), year: from.getFullYear(), asked: total(asked.filter(within)), ordered: total(ordered.filter(within)) };
  });
}

/** This month so far, against the same days last month. `change` is null when there was nothing to compare with. */
export function monthToDate(rows: Dated[], now: Date): { value: number; before: number; change: number | null } {
  const start = new Date(now.getFullYear(), now.getMonth(), 1), last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  // Clamped so that 31 March compares with all of February rather than spilling into March.
  const until = new Date(Math.min(last.getTime() + (now.getTime() - start.getTime()), start.getTime()));
  const value = total(rows.filter(r => r.at >= start && r.at <= now)), before = total(rows.filter(r => r.at >= last && r.at < until));
  return { value, before, change: before > 0 ? Math.round(((value - before) / before) * 100) : null };
}

/** Largest first; everything past `keep` is folded into one line so the list always adds up to the total. */
export function shares(rows: { name: string; amount: number; href?: string }[], keep = 5): Share[] {
  const by = new Map<string, { name: string; value: number; href?: string }>();
  for (const r of rows) { const k = r.href ?? r.name.trim().toLowerCase(), e = by.get(k); if (e) e.value += r.amount; else by.set(k, { name: r.name.trim(), value: r.amount, href: r.href }); }
  const all = total(rows), sorted = [...by.values()].filter(r => r.value > 0).sort((a, b) => b.value - a.value);
  const rest = sorted.slice(keep);
  const list = rest.length > 1 ? [...sorted.slice(0, keep), { name: `${rest.length} others`, value: rest.reduce((s, r) => s + r.value, 0) }] : sorted;
  return list.map(r => ({ ...r, pct: all > 0 ? (r.value / all) * 100 : 0 }));
}

export function median(list: number[]): number | null {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Days from sending a request to its last decision, for decisions in the last 90 days and the 90 before that. */
export function approvalTime(rows: { sent: Date; decided: Date }[], now: Date): { days: number | null; before: number | null; count: number } {
  const between = (from: number, to: number) => rows.filter(r => { const ago = (now.getTime() - r.decided.getTime()) / DAY; return ago >= from && ago < to; }).map(r => Math.max(0, (r.decided.getTime() - r.sent.getTime()) / DAY));
  const recent = between(0, 90);
  return { days: median(recent), before: median(between(90, 180)), count: recent.length };
}

export const daysText = (d: number) => { if (d < 1 / 24) return "Under an hour"; if (d < 1) { const h = Math.max(1, Math.round(d * 24)); return `${h} hour${h === 1 ? "" : "s"}`; } const n = Math.round(d * 10) / 10; return `${n} day${n === 1 ? "" : "s"}`; };

const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);

/** "8 to approve, 1 to send and 1 to decide" */
export function needsLine(actions: string[]): string {
  const n = new Map<string, number>();
  for (const a of actions) n.set(a, (n.get(a) ?? 0) + 1);
  return list([...n].sort((a, b) => b[1] - a[1]).map(([a, c]) => `${c} to ${a.toLowerCase()}`));
}

/** The chart's heading: what these months actually show. */
export function monthsHeadline(months: Month[], currency: string): string {
  const m = (n: number) => moneyShort(n, currency), asked = months.reduce((s, x) => s + x.asked, 0), ordered = months.reduce((s, x) => s + x.ordered, 0);
  if (asked === 0 && ordered === 0) return `Nothing requested or ordered in the last ${months.length} months`;
  if (ordered === 0) return `${m(asked)} requested in the last ${months.length} months, with nothing ordered`;
  const lastOrder = months.findLastIndex(x => x.ordered > 0), quiet = months.length - 1 - lastOrder;
  if (quiet >= 2) return `No orders since ${months[lastOrder].label}${asked > 0 ? `, while ${m(months.slice(lastOrder + 1).reduce((s, x) => s + x.asked, 0))} was requested` : ""}`;
  const best = months.reduce((a, b) => (b.ordered > a.ordered ? b : a));
  return `${m(ordered)} ordered in ${months.length} months, most of it in ${best.label}`.replace("most of it in", best.ordered > ordered / 2 ? "most of it in" : "with the peak in");
}

/** How dependent buying is on its biggest line: "Dell takes 62% of it". */
export function shareLine(s: Share[]): string | null {
  if (s.length === 0 || /^No (category|supplier yet)$/.test(s[0].name)) return null;
  if (s.length === 1) return `All of it is ${s[0].name}`;
  return s[0].pct >= 50 ? `${s[0].name} is ${Math.round(s[0].pct)}% of it` : s.length >= 4 && !/ others$/.test(s[2].name) ? `The top three are ${Math.round(s[0].pct + s[1].pct + s[2].pct)}% of it` : `${s[0].name} leads with ${Math.round(s[0].pct)}%`;
}

export type Fact = { text: string; href: string };
type FactInput = {
  now: Date; currency: string;
  /** Every request in approval. `amount` is null when it is in another currency: counted, but not added up. */
  waiting: { amount: number | null; at: Date; status: string }[];
  late: { amount: number; dueAt: Date }[];
  overdueInvoices: Dated[];
  budgets: { name: string; pct: number; warnPct: number }[];
  endingContracts: { title: string; endDate: Date }[];
  links: { requests: string; orders: string };
};
const STEP: Record<string, string> = { SUBMITTED: "waiting to start approval", MANAGER_APPROVAL: "with managers", DIRECTOR_APPROVAL: "with directors", PROCUREMENT_REVIEW: "with Procurement", FINANCE_APPROVAL: "with Finance" };

/** The few things worth saying out loud, most costly first. Empty when nothing stands out. */
export function standsOut(f: FactInput): Fact[] {
  const m = (n: number) => moneyShort(n, f.currency), out: Fact[] = [];
  if (f.overdueInvoices.length) out.push({ text: `${m(total(f.overdueInvoices))} on ${f.overdueInvoices.length === 1 ? "an approved invoice is" : `${f.overdueInvoices.length} approved invoices is`} past its due date`, href: "/dashboard/invoices" });
  for (const b of f.budgets.filter(b => b.pct >= b.warnPct).sort((a, b) => b.pct - a.pct).slice(0, 2)) out.push({ text: b.pct > 100 ? `${b.name} is ${Math.round(b.pct - 100) || "under 1"}% over budget` : `${b.name} has used ${Math.floor(b.pct)}% of its budget`, href: "/dashboard/budgets" });
  if (f.late.length) out.push({ text: `${f.late.length === 1 ? "1 delivery is" : `${f.late.length} deliveries are`} late, worth ${m(total(f.late))}`, href: f.links.orders });
  if (f.waiting.length >= 3) {
    const by = new Map<string, number>(); for (const w of f.waiting) by.set(w.status, (by.get(w.status) ?? 0) + 1);
    const [step, n] = [...by].sort((a, b) => b[1] - a[1])[0];
    if (n > f.waiting.length / 2 && STEP[step]) out.push({ text: `${n === f.waiting.length ? `All ${n}` : `${n} of the ${f.waiting.length}`} requests in approval are ${STEP[step]}`, href: f.links.requests });
    const valued = f.waiting.flatMap(w => (w.amount === null ? [] : [{ amount: w.amount }])), sum = total(valued), top = [...valued].sort((a, b) => b.amount - a.amount).slice(0, 2);
    if (valued.length === f.waiting.length && valued.length >= 5 && sum > 0 && total(top) / sum >= 0.6) out.push({ text: `Two requests hold ${Math.round((total(top) / sum) * 100)}% of the value waiting for approval`, href: f.links.requests });
  }
  const old = f.waiting.filter(w => f.now.getTime() - w.at.getTime() > 14 * DAY).length;
  if (old) out.push({ text: `${old} request${old === 1 ? " has" : "s have"} waited more than two weeks for approval`, href: f.links.requests });
  if (f.endingContracts.length) out.push({ text: f.endingContracts.length === 1 ? `The contract "${f.endingContracts[0].title}" ends in the next 60 days` : `${f.endingContracts.length} contracts end in the next 60 days`, href: "/dashboard/contracts" });
  return out.slice(0, 4);
}

/** Round axis marks from zero that cover `max`. */
export function axis(max: number): number[] {
  if (max <= 0) return [0];
  // Lakh and crore are not powers of a thousand, but 1, 2 and 5 times a power of ten are round in both systems.
  const raw = max / 4, pow = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * pow).find(s => s >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
