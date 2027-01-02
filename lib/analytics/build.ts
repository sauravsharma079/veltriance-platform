import { median, monthly, periodStart, shares } from "@/lib/dashboard-numbers";
import { day, money, moneyShort } from "@/lib/format";
import type { Block, Choice, Figure, Report, Section, Shade, Sheet, Unit } from "@/lib/analytics/types";

// Turns records into the report. Pure: no database, no clock of its own, so every figure can be tested. A finding is only
// written when the records support it.

const DAY = 86_400_000;
/** What a record says itself, when its figure here was converted. */
type Written = { amount: number; currency: string };
export type OrderFact = { id: string; number: string; at: Date; amount: number; currency: string; written?: Written; status: string; supplierId: string | null; supplier: string | null; country: string | null; risk: string | null; category: string; department: string; costCentre: string | null; account: string | null; requester: string; due: Date | null; arrived: Date | null; services: number; requestSubmitted: Date | null };
export type RequestFact = { id: string; number: string; title: string; at: Date; amount: number; currency: string; written?: Written; status: string; category: string; department: string; requester: string; source: string; automatic: boolean; decided: Date | null; ordered: boolean; delivered: boolean; steps: { label: string; days: number }[] };
export type InvoiceFact = { id: string; number: string; supplier: string; at: Date; due: Date | null; paid: Date | null; amount: number; currency: string; written?: Written; status: string; overridden: boolean; category: string; department: string };
export type ContractFact = { id: string; number: string; title: string; supplierId: string | null; supplier: string | null; status: string; start: Date | null; end: Date | null; value: number | null; currency: string; written?: Written };
export type QuoteFact = { id: string; number: string; title: string; at: Date; currency: string; category: string; won: number; all: number[] };
export type Facts = { company: string; currency: string; /** Said under the figures when something was converted. */ converted?: string | null; now: Date; choice: Choice; has: { invoices: boolean; contracts: boolean; sourcing: boolean; risk: boolean }; orders: OrderFact[]; requests: RequestFact[]; invoices: InvoiceFact[]; contracts: ContractFact[]; quotes: QuoteFact[]; /** Each supplier's first order ever. */ firstOrder: Map<string, Date> };

export const NO_CATEGORY = "No category", NO_DEPARTMENT = "No department";
const sum = <T,>(rows: T[], f: (r: T) => number) => Math.round(rows.reduce((n, r) => n + f(r), 0) * 100) / 100;
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const s = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const back = (d: Date, months: number) => { const x = new Date(d.getFullYear(), d.getMonth() - months, 1); return new Date(x.getFullYear(), x.getMonth(), Math.min(d.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()), d.getHours(), d.getMinutes()); };

export function say(value: number | null, unit: Unit, currency: string, full = false): string {
  if (value === null) return "–";
  if (unit === "money") return (full ? money : moneyShort)(value, currency);
  if (unit === "percent") return `${Math.round(value)}%`;
  if (unit === "days") return value < 1 ? "Under a day" : s(Math.round(value * 10) / 10, "day");
  return value.toLocaleString("en-GB");
}
/** "12% above", or the difference in days or points. Null when there's nothing to compare with or nothing changed. */
export function change(f: Figure): { text: string; up: boolean; good: boolean | null } | null {
  if (f.value === null || f.before == null || f.value === f.before) return null;
  const d = f.value - f.before, up = d > 0, good = f.better ? (f.better === "up") === up : null, big = Math.abs(d);
  if (f.unit === "percent") return Math.round(big) ? { text: `${s(Math.round(big), "point")} ${up ? "up" : "down"}`, up, good } : null;
  if (f.unit === "days") return big >= 0.05 ? { text: `${Math.round(big * 10) / 10} days ${up ? "longer" : "faster"}`, up, good } : null;
  if (!f.before) return null;
  const p = Math.round((big / f.before) * 100);
  return p ? { text: `${p > 999 ? "Over 10 times" : `${p}%`} ${up ? "more" : "less"}`, up, good } : null;
}

const LANDED = (o: OrderFact) => o.status === "RECEIVED" || o.status === "CLOSED";
const late = (o: OrderFact) => !!o.due && !!o.arrived && o.arrived.getTime() > o.due.getTime() + DAY;
const covers = (contracts: ContractFact[]) => {
  const by = new Map<string, ContractFact[]>();
  for (const c of contracts) if (c.supplierId && (c.status === "ACTIVE" || c.status === "EXPIRED")) by.set(c.supplierId, [...(by.get(c.supplierId) ?? []), c]);
  return (o: OrderFact) => !!o.supplierId && !!by.get(o.supplierId)?.some(c => (!c.start || c.start <= o.at) && (!c.end || c.end >= o.at));
};

export function buildReport(f: Facts): Report {
  const { now, currency: cur, choice, has } = f, m = (n: number) => moneyShort(n, cur);
  const from = periodStart(choice.months, now), before = { from: periodStart(choice.months * 2, now), to: back(now, choice.months) };
  const fits = (r: { category: string; department: string }) => (!choice.category || r.category === choice.category) && (!choice.department || r.department === choice.department);
  const inNow = (d: Date) => d >= from && d <= now, inBefore = (d: Date) => d >= before.from && d <= before.to;
  const kept = <T extends { at: Date; currency: string }>(rows: T[], filter: (r: NoInfer<T>) => boolean) => { const all = rows.filter(filter), mine = all.filter(r => r.currency === cur); return { now: mine.filter(r => inNow(r.at)), before: mine.filter(r => inBefore(r.at)), other: all.filter(r => r.currency !== cur && inNow(r.at)).length }; };
  const orders = kept(f.orders, fits), requests = kept(f.requests, fits), invoices = kept(f.invoices, fits), quotes = kept(f.quotes, r => !choice.category || r.category === choice.category);
  const spent = sum(orders.now, o => o.amount), spentBefore = sum(orders.before, o => o.amount);
  const contracted = covers(f.contracts), onContract = (rows: OrderFact[]) => pct(sum(rows.filter(contracted), o => o.amount), sum(rows, o => o.amount));
  // Every request counts here, whatever its currency: how long a decision takes has nothing to do with money.
  const asked = { now: f.requests.filter(r => fits(r) && inNow(r.at)), before: f.requests.filter(r => fits(r) && inBefore(r.at)) };
  const took = (rows: RequestFact[]) => median(rows.filter(r => r.decided && !r.automatic).map(r => Math.max(0, (r.decided!.getTime() - r.at.getTime()) / DAY)));
  const yes = (rows: RequestFact[]) => rows.filter(r => r.status === "APPROVED" || r.status === "PO_CREATED"), hands = (rows: RequestFact[]) => pct(yes(rows).filter(r => r.automatic).length, yes(rows).length);
  const saved = (rows: QuoteFact[]) => rows.map(q => ({ ...q, saved: q.all.length > 1 ? Math.max(0, sum(q.all, x => x) / q.all.length - q.won) : 0 })), savings = saved(quotes.now), savedTotal = sum(savings, q => q.saved);
  const used = (rows: OrderFact[]) => new Set(rows.flatMap(o => (o.supplierId ? [o.supplierId] : []))).size;
  const byCategory = shares(orders.now.map(o => ({ name: o.category, amount: o.amount })), 10), bySupplier = shares(orders.now.map(o => ({ name: o.supplier ?? "No supplier yet", amount: o.amount, ...(o.supplierId && { href: `/suppliers/${o.supplierId}` }) })), 10);
  const landed = (rows: OrderFact[]) => rows.filter(o => LANDED(o) && o.due && o.arrived), onTime = (rows: OrderFact[]) => { const d = landed(rows); return pct(d.filter(o => !late(o)).length, d.length); };
  const span = `last ${choice.months} months`;

  const typical = took(asked.now), steps = new Map<string, number[]>();
  for (const r of asked.now) for (const x of r.steps) steps.set(x.label, [...(steps.get(x.label) ?? []), x.days]);
  const slow = [...steps].map(([label, d]) => ({ label, value: median(d)!, note: s(d.length, "decision") })).sort((a, b) => b.value - a.value).slice(0, 8);

  const sections: Section[] = [];
  const add = (key: string, label: string, figures: Figure[], blocks: (Block | false)[], empty: string) => sections.push({ key, label, figures, blocks: blocks.filter((b): b is Block => !!b && hasData(b)), empty });
  const contractFigure: Figure = { key: "contracted", label: "Bought under a contract", unit: "percent", value: onContract(orders.now), before: onContract(orders.before), better: "up", note: "Of what was ordered" };
  const savedFigure: Figure = { key: "saved", label: "Saved by asking for quotes", unit: "money", value: savedTotal, before: sum(saved(quotes.before), q => q.saved), better: "up", note: "Against the average quote" };

  // ── Overview
  const flow = monthly(requests.now.map(r => ({ amount: r.amount, at: r.at })), orders.now.map(o => ({ amount: o.amount, at: o.at })), choice.months, now), peak = flow.reduce((a, b) => (b.ordered > a.ordered ? b : a), flow[0]);
  const run = running(orders.now, orders.before, from, before.from, now, choice.months);
  add("overview", "Overview", [
    { key: "ordered", label: "Ordered", unit: "money", value: spent, before: spentBefore },
    { key: "orders", label: "Orders", unit: "count", value: orders.now.length, before: orders.before.length },
    { key: "requests", label: "Requests", unit: "count", value: asked.now.length, before: asked.before.length },
    { key: "approval", label: "Typical time to approve", unit: "days", value: typical, before: took(asked.before), better: "down", note: "From sent to last decision" },
    { key: "suppliers", label: "Suppliers used", unit: "count", value: used(orders.now), before: used(orders.before) },
    { key: "hands", label: "Approved without anyone", unit: "percent", value: hands(asked.now), before: hands(asked.before), better: "up", note: "By your policy rules" },
    ...(has.contracts ? [contractFigure] : []), ...(has.sourcing ? [savedFigure] : []),
  ], [
    { kind: "columns", key: "flow", title: spent ? `${peak.label} was the biggest month, with ${m(peak.ordered)} ordered` : `Nothing ordered in the ${span}`, what: "Requested and ordered, by month", unit: "money", series: ["Requested", "Ordered"], rows: flow.map(x => ({ label: `${x.label} ${String(x.year).slice(2)}`, values: [x.asked, x.ordered] })) },
    { kind: "lines", key: "running", title: spentBefore ? (Math.round(Math.abs(spent - spentBefore) / spentBefore * 100) ? `${m(Math.abs(spent - spentBefore))} ${spent > spentBefore ? "more" : "less"} than by this point in the ${choice.months} months before` : `Level with the ${choice.months} months before`) : `${m(spent)} ordered so far`, what: "Running total of orders", unit: "money", series: ["This period", ...(spentBefore ? ["The period before"] : [])], rows: run.map(r => ({ label: r.label, values: spentBefore ? r.values : r.values.slice(0, 1) })) },
    bars("categories", top(byCategory, n => `${n} takes the largest share`), "Ordered, by category", byCategory.slice(0, 6).map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%`, ...(pickable(c.name) && { pick: { filter: "category" as const, value: c.name } }) }))),
    bars("suppliers-top", top(bySupplier, n => `${n} is the largest supplier`), "Ordered, by supplier", bySupplier.slice(0, 6).map(x => ({ label: x.name, value: x.value, note: `${Math.round(x.pct)}%`, href: x.href }))),
  ], `Nothing was requested or ordered in the ${span}.`);

  // ── Spending
  const departments = shares(orders.now.map(o => ({ name: o.department, amount: o.amount })), 10), centres = shares(orders.now.flatMap(o => (o.costCentre ? [{ name: o.costCentre, amount: o.amount }] : [])), 10), accounts = shares(orders.now.flatMap(o => (o.account ? [{ name: o.account, amount: o.amount }] : [])), 10);
  const rows = byCategory.slice(0, 8).filter(c => !/^\d+ others$/.test(c.name)), heat = rows.map(c => ({ label: c.name, values: monthly([], orders.now.filter(o => o.category.trim().toLowerCase() === c.name.toLowerCase()).map(o => ({ amount: o.amount, at: o.at })), choice.months, now).map(x => x.ordered) }));
  const services = sum(orders.now, o => o.services), goods = Math.max(0, Math.round((spent - services) * 100) / 100), hot = heat.flatMap(r => r.values.map((v, i) => ({ v, label: r.label, month: flow[i].label }))).sort((a, b) => b.v - a.v)[0];
  add("spending", "Spending", [
    { key: "ordered", label: "Ordered", unit: "money", value: spent, before: spentBefore },
    { key: "average", label: "Average order", unit: "money", value: orders.now.length ? spent / orders.now.length : null, before: orders.before.length ? spentBefore / orders.before.length : null },
    { key: "largest", label: "Largest order", unit: "money", value: orders.now.length ? Math.max(...orders.now.map(o => o.amount)) : null, note: orders.now.length ? orders.now.reduce((a, b) => (b.amount > a.amount ? b : a)).number : undefined },
    { key: "uncoded", label: "Without an account code", unit: "percent", value: pct(orders.now.filter(o => !o.account).length, orders.now.length), before: pct(orders.before.filter(o => !o.account).length, orders.before.length), better: "down", note: "Of orders" },
  ], [
    { kind: "heat", key: "heat", title: hot?.v ? `${hot.label} in ${hot.month} was the busiest, at ${m(hot.v)}` : "No spending to show", what: "Ordered, by category and month", unit: "money", columns: flow.map(x => x.label), rows: heat },
    bars("all-categories", top(byCategory, n => `${n} leads`), "Ordered, by category", byCategory.map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%`, ...(pickable(c.name) && { pick: { filter: "category" as const, value: c.name } }) }))),
    bars("departments", top(departments, n => `${n} ordered the most`, NO_DEPARTMENT), "Ordered, by department", departments.map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%`, ...(pickable(c.name) && { pick: { filter: "department" as const, value: c.name } }) }))),
    bars("centres", top(centres, n => `Most was charged to ${n}`), "Ordered, by cost centre", centres.map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%` }))),
    bars("accounts", top(accounts, n => `Most was booked to ${n}`), "Ordered, by account code", accounts.map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%` }))),
    { kind: "parts", key: "kinds", title: services > goods ? "More went on services than on goods" : services ? "More went on goods than on services" : "Everything ordered was goods", what: "Ordered, by kind", unit: "money", rows: [{ label: "Goods", value: goods, shade: "main" }, { label: "Services", value: services, shade: "pale" }] },
  ], `Nothing was ordered in the ${span}.`);

  // ── Suppliers
  const top3 = pct(sum(bySupplier.slice(0, 3), x => x.value), spent), fresh = new Set(orders.now.flatMap(o => (o.supplierId && f.firstOrder.get(o.supplierId)! >= from ? [o.supplierId] : []))).size;
  const delivery = new Map<string, OrderFact[]>(); for (const o of landed(orders.now)) delivery.set(o.supplier ?? "", [...(delivery.get(o.supplier ?? "") ?? []), o]);
  const punctual = [...delivery].filter(([n, d]) => n && d.length >= 2).map(([label, d]) => ({ label, value: pct(d.filter(o => !late(o)).length, d.length)!, note: s(d.length, "delivery", "deliveries"), href: `/suppliers/${d[0].supplierId}` })).sort((a, b) => a.value - b.value).slice(0, 10);
  const RISK: [string | null, string, Shade][] = [["LOW", "Low risk", "good"], ["MEDIUM", "Medium risk", "waiting"], ["HIGH", "High risk", "bad"], ["CRITICAL", "Critical risk", "bad"], [null, "Not rated", "quiet"]];
  const risks = RISK.map(([k, label, shade]) => ({ label, shade, value: sum(orders.now.filter(o => (k === null ? !RISK.some(([x]) => x && x === o.risk) : o.risk === k)), o => o.amount) })).filter(r => r.value > 0), risky = sum(risks.filter(r => r.shade === "bad"), r => r.value), countries = shares(orders.now.flatMap(o => (o.country ? [{ name: o.country, amount: o.amount }] : [])), 8);
  add("suppliers", "Suppliers", [
    { key: "used", label: "Suppliers used", unit: "count", value: used(orders.now), before: used(orders.before) },
    { key: "fresh", label: "Used for the first time", unit: "count", value: fresh },
    { key: "top3", label: "Share of the largest three", unit: "percent", value: top3, note: "Of what was ordered" },
    { key: "ontime", label: "Delivered on time", unit: "percent", value: onTime(orders.now), before: onTime(orders.before), better: "up", note: s(landed(orders.now).length, "delivery", "deliveries") },
  ], [
    bars("suppliers", top3 !== null && bySupplier.length > 3 ? `The largest three take ${Math.round(top3)}% of spending` : top(bySupplier, n => `${n} is the largest supplier`), "Ordered, by supplier", bySupplier.map(x => ({ label: x.name, value: x.value, note: `${Math.round(x.pct)}%`, href: x.href }))),
    punctual.length > 0 && { kind: "bars", key: "punctual", title: punctual[0].value < 100 ? `${punctual[0].label} is late most often` : "Everyone with two or more deliveries was on time", what: "Delivered by the agreed date, for suppliers with at least two deliveries", unit: "percent", rows: punctual },
    has.risk && { kind: "parts", key: "risk", title: risky ? `${m(risky)} went to suppliers rated high risk or above` : "Nothing went to suppliers rated high risk", what: "Ordered, by the supplier's risk rating today", unit: "money", rows: risks },
    bars("countries", top(countries, n => `Most was bought from ${n}`), "Ordered, by the supplier's country", countries.map(c => ({ label: c.name, value: c.value, note: `${Math.round(c.pct)}%` }))),
  ], `Nothing was ordered from a supplier in the ${span}.`);

  // ── Requests and approvals
  const spread: [string, (d: number) => boolean][] = [["Same day", d => d < 1], ["1 to 2 days", d => d >= 1 && d < 3], ["3 to 5 days", d => d >= 3 && d < 6], ["6 to 10 days", d => d >= 6 && d < 11], ["Over 10 days", d => d >= 11]];
  const waits = asked.now.filter(r => r.decided && !r.automatic).map(r => (r.decided!.getTime() - r.at.getTime()) / DAY), quick = waits.filter(d => d < 3).length;
  const reached = [["Submitted", asked.now.length], ["Approved", yes(asked.now).length], ["Ordered", asked.now.filter(r => r.ordered).length], ["Delivered", asked.now.filter(r => r.delivered).length]] as const, refused = asked.now.filter(r => r.status === "REJECTED").length;
  const SOURCE: [string, string, Shade][] = [["CHATBOT", "In their own words", "main"], ["FORM", "On the form", "pale"], ["PUNCHOUT", "From a supplier's shop", "quiet"]];
  const ways = SOURCE.map(([k, label, shade]) => ({ label, shade, value: asked.now.filter(r => r.source === k).length })).filter(x => x.value > 0);
  add("requests", "Requests", [
    { key: "requests", label: "Requests", unit: "count", value: asked.now.length, before: asked.before.length },
    { key: "approval", label: "Typical time to approve", unit: "days", value: typical, before: took(asked.before), better: "down", note: "From sent to last decision" },
    { key: "hands", label: "Approved without anyone", unit: "percent", value: hands(asked.now), before: hands(asked.before), better: "up", note: "By your policy rules" },
    { key: "refused", label: "Not approved", unit: "percent", value: pct(refused, asked.now.length), before: pct(asked.before.filter(r => r.status === "REJECTED").length, asked.before.length), note: s(refused, "request") },
  ], [
    { kind: "bars", key: "reached", title: asked.now.length ? `${Math.round((reached[2][1] / asked.now.length) * 100)}% of requests have become orders` : "No requests", what: "How far this period's requests have got", unit: "count", rows: reached.map(([label, value]) => ({ label, value, ...(asked.now.length && { note: `${Math.round((value / asked.now.length) * 100)}%` }) })) },
    waits.length > 0 && { kind: "columns", key: "waits", title: `${Math.round((quick / waits.length) * 100)}% were decided within two days`, what: "Requests, by how long they took to approve", unit: "count", series: ["Requests"], rows: spread.map(([label, is]) => ({ label, values: [waits.filter(is).length] })) },
    slow.length > 0 && { kind: "bars", key: "slow", title: slow.length > 1 ? `${slow[0].label} takes the longest` : `${slow[0].label} usually takes ${say(slow[0].value, "days", cur).toLowerCase()}`, what: "Typical time at each approval step", unit: "days", rows: slow },
    ways.length > 0 && { kind: "parts", key: "ways", title: wayIn(ways), what: "How requests were made", unit: "count", rows: ways },
  ], `No requests were submitted in the ${span}.`);

  // ── Invoices
  if (has.invoices) {
    const real = (rows: InvoiceFact[]) => rows.filter(i => i.status !== "REJECTED"), ACCEPTED = ["MATCHED", "APPROVED", "PAID"], clean = (rows: InvoiceFact[]) => pct(rows.filter(i => ACCEPTED.includes(i.status) && !i.overridden).length, rows.length);
    const open = f.invoices.filter(i => fits(i) && i.currency === cur && !["PAID", "REJECTED"].includes(i.status)), overdue = open.filter(i => i.due && i.due < now), age = (i: InvoiceFact) => (i.due ? (now.getTime() - i.due.getTime()) / DAY : 0);
    const paid = f.invoices.filter(i => fits(i) && i.currency === cur && i.paid), pay = (rows: InvoiceFact[]) => median(rows.map(i => Math.max(0, (i.paid!.getTime() - i.at.getTime()) / DAY)));
    const months = monthly(real(invoices.now).map(i => ({ amount: i.amount, at: i.at })), paid.filter(i => inNow(i.paid!)).map(i => ({ amount: i.amount, at: i.paid! })), choice.months, now), owed = sum(overdue, i => i.amount), problem = invoices.now.filter(i => i.status === "EXCEPTION");
    add("invoices", "Invoices", [
      { key: "invoiced", label: "Invoiced", unit: "money", value: sum(real(invoices.now), i => i.amount), before: sum(real(invoices.before), i => i.amount) },
      { key: "clean", label: "Matched without help", unit: "percent", value: clean(invoices.now), before: clean(invoices.before), better: "up", note: "To the order and delivery" },
      { key: "pay", label: "Typical time to pay", unit: "days", value: pay(paid.filter(i => inNow(i.paid!))), before: pay(paid.filter(i => inBefore(i.paid!))), note: "From the invoice's date" },
      { key: "overdue", label: "Overdue now", unit: "money", value: owed, note: s(overdue.length, "invoice") },
    ], [
      { kind: "columns", key: "paid", title: sum(months, x => x.ordered) ? `${m(sum(months, x => x.ordered))} paid in the ${span}` : `Nothing paid in the ${span}`, what: "Invoiced and paid, by month", unit: "money", series: ["Invoiced", "Paid"], rows: months.map(x => ({ label: `${x.label} ${String(x.year).slice(2)}`, values: [x.asked, x.ordered] })) },
      open.length > 0 && { kind: "columns", key: "ageing", title: owed ? `${m(owed)} is past its due date` : "Nothing is overdue", what: "Unpaid now, by how late it is", unit: "money", series: ["Unpaid"], rows: ([["Not due yet", a => a <= 0], ["Up to 30 days late", a => a > 0 && a <= 30], ["31 to 60 days", a => a > 30 && a <= 60], ["Over 60 days", a => a > 60]] as [string, (a: number) => boolean][]).map(([label, is]) => ({ label, values: [sum(open.filter(i => is(age(i))), i => i.amount)] })) },
      { kind: "parts", key: "outcome", title: problem.length ? `${s(problem.length, "invoice needs", "invoices need")} a person to sort out` : "No invoice is stuck", what: "This period's invoices, by how the check went", unit: "count", rows: ([["Matched", i => ACCEPTED.includes(i.status) && !i.overridden, "good"], ["Accepted by a person", i => ACCEPTED.includes(i.status) && i.overridden, "waiting"], ["Doesn't match yet", i => i.status === "EXCEPTION", "bad"], ["Not checked yet", i => i.status === "RECEIVED", "pale"], ["Rejected", i => i.status === "REJECTED", "quiet"]] as [string, (i: InvoiceFact) => boolean, Shade][]).map(([label, is, shade]) => ({ label, shade, value: invoices.now.filter(is).length })).filter(r => r.value > 0) },
    ], `No invoices arrived in the ${span}.`);
  }

  // ── Contracts and quotes
  if (has.contracts || has.sourcing) {
    const live = f.contracts.filter(c => c.status === "ACTIVE" && (!c.end || c.end >= now)), soon = live.filter(c => c.end && c.end.getTime() <= now.getTime() + 90 * DAY), under = sum(orders.now.filter(contracted), o => o.amount);
    const ends = Array.from({ length: 12 }, (_, i) => { const a = new Date(now.getFullYear(), now.getMonth() + i, 1), b = new Date(now.getFullYear(), now.getMonth() + i + 1, 1); return { label: `${a.toLocaleString("en-GB", { month: "short" })} ${String(a.getFullYear()).slice(2)}`, values: [live.filter(c => c.end && c.end >= a && c.end < b).length] }; }), best = savings.filter(q => q.saved > 0).sort((a, b) => b.saved - a.saved).slice(0, 8);
    add("agreements", has.contracts && has.sourcing ? "Contracts and quotes" : has.contracts ? "Contracts" : "Quotes", [
      ...(has.contracts ? [{ key: "live", label: "Contracts in force", unit: "count" as const, value: live.length }, { key: "soon", label: "Ending within 90 days", unit: "count" as const, value: soon.length, note: soon[0]?.end ? `Next: ${day(soon.reduce((a, b) => (b.end! < a.end! ? b : a)).end!)}` : undefined }, contractFigure] : []), ...(has.sourcing ? [savedFigure] : []),
    ], [
      has.contracts && { kind: "parts", key: "cover", title: spent ? `${Math.round((under / spent) * 100)}% of spending was under a contract` : "Nothing ordered", what: "Ordered, by whether the supplier had a contract at the time", unit: "money", rows: [{ label: "Under a contract", value: under, shade: "main" }, { label: "Without one", value: Math.max(0, Math.round((spent - under) * 100) / 100), shade: "pale" }] },
      has.contracts && { kind: "columns", key: "ends", title: soon.length ? `${s(soon.length, "contract ends", "contracts end")} within 90 days` : "No contract ends within 90 days", what: "Contracts ending, over the next 12 months", unit: "count", series: ["Contracts"], rows: ends },
      has.sourcing && { kind: "bars", key: "savings", title: best.length ? `${m(savedTotal)} saved against the average quote` : "No savings yet", what: "Saved by each request for quotes, against the average of the quotes", unit: "money", rows: best.map(q => ({ label: q.title, value: q.saved, note: s(q.all.length, "quote"), href: `/sourcing/${q.id}` })) },
    ], "No contracts or finished requests for quotes yet.");
  }

  return {
    company: f.company, currency: cur, months: choice.months, from, to: now, madeAt: now, otherCurrencies: orders.other + requests.other + invoices.other, converted: f.converted ?? null,
    filters: [...(choice.category ? [{ label: "Category", value: choice.category }] : []), ...(choice.department ? [{ label: "Department", value: choice.department }] : [])],
    points: points(f, { spent, spentBefore, byCategory, before: orders.before, top3, slow, refused, sections }), sections, sheets: sheets(f, orders.now, asked.now, has.invoices ? f.invoices.filter(i => fits(i) && inNow(i.at)) : null, has.contracts ? f.contracts : null),
  };

  function bars(key: string, title: string, what: string, list: Extract<Block, { kind: "bars" }>["rows"]): Block { return { kind: "bars", key, title, what, unit: "money", rows: list }; }
}

const pickable = (name: string) => !/^\d+ others$/.test(name) && name !== NO_CATEGORY && name !== NO_DEPARTMENT;
const top = (list: { name: string; pct: number }[], lead: (n: string) => string, blank = NO_CATEGORY) => { const first = list.find(x => x.name !== blank && pickable(x.name)); return !first ? (blank === NO_DEPARTMENT ? "No department was given" : "No category was given") : `${lead(first.name)}, ${Math.round(first.pct)}%`; };
/** "Most requests were made on the form", when it's over half of them. */
const wayIn = (ways: { label: string; value: number }[]) => { const first = ways.reduce((a, b) => (b.value > a.value ? b : a)), all = sum(ways, w => w.value), how = first.label.charAt(0).toLowerCase() + first.label.slice(1); return `${ways.length === 1 ? "Every request was" : first.value > all / 2 ? "Most requests were" : "More requests were"} made ${how.replace("their", "people's")}${ways.length > 1 && first.value <= all / 2 ? " than any other way" : ""}`; };
const hasData = (b: Block) => (b.kind === "bars" || b.kind === "parts" ? b.rows.some(r => r.value > 0) : b.rows.some(r => (r.values as (number | null)[]).some(v => (v ?? 0) > 0)));

/** Orders added up week by week, beside the same stretch before. The line stops at today. */
function running(now: OrderFact[], before: OrderFact[], from: Date, fromBefore: Date, today: Date, months: number) {
  const end = new Date(from.getFullYear(), from.getMonth() + months, 1), points = Math.ceil((end.getTime() - from.getTime()) / DAY / 7);
  const upTo = (rows: OrderFact[], start: Date, days: number) => { const edge = start.getTime() + days * DAY; return Math.round(rows.reduce((n, o) => (o.at.getTime() < edge ? n + o.amount : n), 0) * 100) / 100; };
  return Array.from({ length: points }, (_, i) => { const days = (i + 1) * 7, at = new Date(from.getTime() + i * 7 * DAY); return { label: `${at.getDate()} ${at.toLocaleString("en-GB", { month: "short" })}`, values: [at > today ? null : upTo(now, from, days), upTo(before, fromBefore, days)] }; });
}

/** Up to five sentences worth reading first. Each one needs a real difference behind it. */
function points(f: Facts, x: { spent: number; spentBefore: number; byCategory: { name: string; value: number }[]; before: OrderFact[]; top3: number | null; slow: { label: string; value: number }[]; refused: number; sections: Section[] }): string[] {
  const m = (n: number) => moneyShort(n, f.currency), out: string[] = [], find = (sec: string, key: string) => x.sections.find(q => q.key === sec)?.figures.find(q => q.key === key);
  if (x.spent && x.spentBefore) { const p = Math.round((x.spent / x.spentBefore - 1) * 100); if (Math.abs(p) >= 5) out.push(`Spending is ${Math.abs(p) > 999 ? "over 10 times" : `${Math.abs(p)}%`} ${p > 0 ? "above" : "below"} the ${f.choice.months} months before.`); }
  const was = new Map<string, number>(); for (const o of x.before) was.set(o.category, (was.get(o.category) ?? 0) + o.amount);
  const moved = x.byCategory.filter(c => was.has(c.name)).map(c => ({ ...c, by: c.value - was.get(c.name)! })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by))[0];
  if (moved && x.spent && Math.abs(moved.by) >= x.spent * 0.1) out.push(`${moved.name} moved the most, ${moved.by > 0 ? "up" : "down"} ${m(Math.abs(moved.by))}.`);
  const overdue = find("invoices", "overdue"); if (overdue?.value) out.push(`${m(overdue.value)} of invoices are overdue.`);
  const cover = find("agreements", "contracted"); if (x.spent && cover?.value != null && cover.value < 50) out.push(`${m(x.spent * (1 - cover.value / 100))} was ordered from suppliers without a contract.`);
  if (x.slow[0]?.value >= 2) out.push(`${x.slow[0].label} is the slowest approval, usually ${say(x.slow[0].value, "days", f.currency).toLowerCase()}.`);
  if (x.top3 !== null && x.top3 >= 70 && (find("suppliers", "used")?.value ?? 0) > 3) out.push(`Three suppliers take ${Math.round(x.top3)}% of spending.`);
  const ontime = find("suppliers", "ontime"); if (ontime?.value != null && ontime.value < 80) out.push(`${Math.round(100 - ontime.value)}% of deliveries came late.`);
  const soon = find("agreements", "soon"); if (soon?.value) out.push(`${s(soon.value, "contract ends", "contracts end")} within 90 days.`);
  return out.slice(0, 5);
}

/** The records behind the figures, for whoever wants to work on them. Each is in its own currency, with what it came to in the report's beside it. */
function sheets(f: Facts, orders: OrderFact[], requests: RequestFact[], invoices: InvoiceFact[] | null, contracts: ContractFact[] | null): Sheet[] {
  const word = (x: string) => x.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase()), t = (...labels: string[]) => labels.map(label => ({ label, kind: "text" as const })), d = (label: string) => ({ label, kind: "date" as const }), a = { label: "Amount", kind: "money" as const };
  type Row = { currency: string; written?: Written };
  const own = (r: Row, v: number | null): (string | number | null)[] => [r.written?.currency ?? r.currency, r.written?.amount ?? v], also = (rows: Row[]) => rows.some(r => r.written || r.currency !== f.currency), inReport = (rows: Row[]) => (also(rows) ? [{ label: `In ${f.currency}`, kind: "money" as const, currency: f.currency }] : []), converted = (rows: Row[], r: Row, v: number | null) => (also(rows) ? [r.currency === f.currency ? v : null] : []);
  const ORDER: Record<string, string> = { SENT: "Sent", ACKNOWLEDGED: "Confirmed", PARTIALLY_RECEIVED: "Partly delivered", RECEIVED: "Delivered", CLOSED: "Closed" }, REQUEST: Record<string, string> = { PO_CREATED: "Ordered", REJECTED: "Not approved", APPROVED: "Approved", CANCELLED: "Cancelled" }, INVOICE: Record<string, string> = { RECEIVED: "Not checked yet", EXCEPTION: "Doesn't match", APPROVED: "To pay" }, SOURCES: Record<string, string> = { CHATBOT: "In their own words", FORM: "Form", PUNCHOUT: "Supplier's shop" };
  return [
    { name: "Orders", columns: [...t("Order"), d("Date"), ...t("Supplier", "Country", "Category", "Department", "Cost centre", "Account code", "Requested by", "Status"), d("Due"), d("Delivered"), ...t("Currency"), a, ...inReport(orders)], rows: orders.map(o => [o.number, o.at, o.supplier, o.country, o.category, o.department, o.costCentre, o.account, o.requester, ORDER[o.status] ?? word(o.status), o.due, o.arrived, ...own(o, o.amount), ...converted(orders, o, o.amount)]) },
    { name: "Requests", columns: [...t("Request", "Title"), d("Submitted"), ...t("Requested by", "Category", "Department", "How it was made", "Status"), d("Last decision"), ...t("Currency"), a, ...inReport(requests)], rows: requests.map(r => [r.number, r.title, r.at, r.requester, r.category, r.department, SOURCES[r.source] ?? word(r.source), REQUEST[r.status] ?? "In approval", r.decided, ...own(r, r.amount), ...converted(requests, r, r.amount)]) },
    ...(invoices ? [{ name: "Invoices", columns: [...t("Invoice", "Supplier"), d("Invoice date"), d("Due"), d("Paid"), ...t("Status", "Currency"), a, ...inReport(invoices)], rows: invoices.map(i => [i.number, i.supplier, i.at, i.due, i.paid, INVOICE[i.status] ?? word(i.status), ...own(i, i.amount), ...converted(invoices, i, i.amount)]) }] : []),
    ...(contracts ? [{ name: "Contracts", columns: [...t("Contract", "Title", "Supplier", "Status"), d("Starts"), d("Ends"), ...t("Currency"), { label: "Value", kind: "money" as const }, ...inReport(contracts)], rows: contracts.map(c => [c.number, c.title, c.supplier, c.status === "ACTIVE" ? "In force" : word(c.status), c.start, c.end, ...own(c, c.value), ...converted(contracts, c, c.value)]) }] : []),
  ].filter(x => x.rows.length > 0);
}
