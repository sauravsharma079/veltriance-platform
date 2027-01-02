import { test } from "node:test";
import assert from "node:assert/strict";
import { mainCurrency } from "@/lib/today";
import { approvalTime, axis, daysText, median, monthly, monthsHeadline, monthToDate, needsLine, readPeriod, shareLine, shares, standsOut } from "@/lib/dashboard-numbers";

const o = (y: number, m: number, d: number, amount: number) => ({ at: new Date(y, m - 1, d, 9), amount });
const NOW = new Date(2026, 11, 29, 12), ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

test("month to date compares the same days, and is null with nothing to compare", () => {
  const now = new Date(2026, 11, 10, 12);
  assert.deepEqual(monthToDate([o(2026, 11, 5, 100), o(2026, 11, 25, 900), o(2026, 12, 3, 150)], now), { value: 150, before: 100, change: 50 });
  assert.equal(monthToDate([o(2026, 12, 3, 150)], now).change, null);
  // 31 March must not reach past the end of February
  assert.equal(monthToDate([o(2026, 2, 28, 100), o(2026, 3, 2, 100)], new Date(2026, 2, 31, 12)).change, 0);
});
test("months run in order across a year end, and leave out anything older", () => {
  const m = monthly([o(2026, 12, 31, 5)], [o(2027, 1, 1, 10), o(2026, 10, 31, 99)], 3, new Date(2027, 0, 20));
  assert.deepEqual(m.map(x => [x.label, x.year, x.asked, x.ordered]), [["Nov", 2026, 0, 0], ["Dec", 2026, 5, 0], ["Jan", 2027, 0, 10]]);
});
test("shares: spelling variants join, long lists fold, and the parts add up", () => {
  const s = shares([...Array.from({ length: 8 }, (_, i) => ({ name: `C${i}`, amount: 10 + i })), { name: "c7 ", amount: 3 }]);
  assert.deepEqual([s.length, s[0].name, s[0].value, s[5].name], [6, "C7", 20, "3 others"]);
  assert.equal(s.reduce((a, r) => a + r.value, 0), 111);
  assert.ok(Math.abs(s.reduce((a, r) => a + r.pct, 0) - 100) < 1e-9);
  assert.equal(shares(Array.from({ length: 6 }, (_, i) => ({ name: `C${i}`, amount: 1 }))).length, 6); // never "1 others"
  assert.deepEqual(shares([]), []);
  assert.equal(shares([{ name: "Acme", amount: 1, href: "/1" }, { name: "Acme", amount: 1, href: "/2" }]).length, 2); // same name, different suppliers
});
test("share sentences match the numbers", () => {
  assert.equal(shareLine(shares([{ name: "IT", amount: 62 }, { name: "Travel", amount: 38 }])), "IT is 62% of it");
  assert.equal(shareLine(shares([{ name: "IT", amount: 5 }])), "All of it is IT");
  assert.equal(shareLine(shares([30, 25, 25, 20].map((amount, i) => ({ name: `C${i}`, amount })))), "The top three are 80% of it");
  assert.equal(shareLine([]), null); assert.equal(shareLine(shares([{ name: "No category", amount: 5 }])), null);
});
test("approval time is the median, by when it was decided", () => {
  const r = approvalTime([{ sent: ago(12), decided: ago(10) }, { sent: ago(14), decided: ago(10) }, { sent: ago(60), decided: ago(20) }, { sent: ago(101), decided: ago(100) }], NOW);
  assert.deepEqual([r.days, r.before, r.count], [4, 1, 3]);
  assert.equal(approvalTime([], NOW).days, null); assert.equal(median([1, 2]), 1.5);
  assert.deepEqual([0.01, 0.5, 0.99, 1, 2.34].map(daysText), ["Under an hour", "12 hours", "24 hours", "1 day", "2.3 days"]);
});
test("the chart heading says what the months show", () => {
  const h = (...p: [number, number][]) => monthsHeadline(p.map(([asked, ordered], i) => ({ label: `M${i}`, year: 2026, asked, ordered })), "INR");
  assert.equal(h([0, 0], [0, 0], [0, 0]), "Nothing requested or ordered in the last 3 months");
  assert.equal(h([100000, 0], [0, 0], [0, 0]), "₹1L requested in the last 3 months, with nothing ordered");
  assert.equal(h([0, 100000], [0, 0], [300000, 0]), "No orders since M0, while ₹3L was requested");
  assert.equal(h([0, 100000], [0, 400000], [0, 0]), "₹5L ordered in 3 months, most of it in M1");
  assert.equal(h([0, 100000], [0, 200000], [0, 200000]), "₹5L ordered in 3 months, with the peak in M1");
});
test("what stands out: only what the records support", () => {
  const base = { now: NOW, currency: "INR", waiting: [], late: [], overdueInvoices: [], budgets: [], endingContracts: [], links: { requests: "/r", orders: "/o" } };
  assert.deepEqual(standsOut(base), []);
  const w = (amount: number, d: number, status = "PROCUREMENT_REVIEW") => ({ amount, at: ago(d), status });
  assert.deepEqual(standsOut({ ...base, waiting: [w(400, 2), w(400, 20), w(50, 1), w(50, 1, "FINANCE_APPROVAL"), w(100, 1)] }).map(f => f.text), ["4 of the 5 requests in approval are with Procurement", "Two requests hold 80% of the value waiting for approval", "1 request has waited more than two weeks for approval"]);
  assert.equal(standsOut({ ...base, waiting: [w(1, 1), w(1, 1), w(1, 1)] })[0].text, "All 3 requests in approval are with Procurement");
  // Another currency still counts as a request, and rules out a claim about the total value.
  assert.deepEqual(standsOut({ ...base, waiting: [w(400, 2), w(400, 2), w(5, 1), w(5, 1), w(5, 1), { ...w(0, 20), amount: null }] }).map(f => f.text), ["All 6 requests in approval are with Procurement", "1 request has waited more than two weeks for approval"]);
  const b = standsOut({ ...base, budgets: [{ name: "A", pct: 79.9, warnPct: 80 }, { name: "B", pct: 100, warnPct: 80 }, { name: "C", pct: 112.4, warnPct: 80 }], late: [{ amount: 200000, dueAt: ago(3) }] });
  assert.deepEqual(b.map(f => f.text), ["C is 12% over budget", "B has used 100% of its budget", "1 delivery is late, worth ₹2L"]);
});
test("small pieces", () => {
  assert.equal(mainCurrency(["USD", "INR", "INR"]), "INR"); assert.equal(mainCurrency([]), "USD");
  assert.equal(needsLine(["Approve", "Send", "Approve", "Decide"]), "2 to approve, 1 to send and 1 to decide");
  assert.deepEqual(axis(55), [0, 20, 40, 60]); assert.deepEqual(axis(0), [0]);
  for (const n of [1, 7, 99, 1234, 27500000]) { const a = axis(n); assert.ok(a.at(-1)! >= n && a.length <= 6 && a.length >= 3); }
  assert.deepEqual(["3", "12", "7", undefined, ["3"]].map(readPeriod), [3, 12, 6, 6, 6]);
});
