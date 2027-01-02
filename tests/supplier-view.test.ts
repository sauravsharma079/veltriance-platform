import { test } from "node:test";
import { changeWords, initials, performance } from "../lib/supplier-profile";
import assert from "node:assert/strict";
import { threeWayMatch } from "@/lib/invoice-match";
import { briefFor, issuesForSupplier } from "@/lib/supplier-view";

test("a supplier gets what was asked for, never why", () => {
  const request = { description: " 40 desks, oak ", businessJustification: "The old supplier is failing us" };
  assert.equal(briefFor(request), "40 desks, oak");
  assert.equal(briefFor({ ...request, description: null }), null);
  assert.equal(briefFor({ ...request, description: "  " }), null);
});

test("a supplier isn't told how far over the order's price we'd go", () => {
  const { issues } = threeWayMatch({
    invoice: { supplierId: "s", currency: "INR", subtotal: 1200, taxAmount: 0, totalAmount: 1200, invoiceDate: new Date(2026, 5, 1), lines: [{ poLineId: "a", description: "Desk", quantity: 10, unitPrice: 120, lineTotal: 1200 }] },
    po: { status: "SENT", supplierId: "s", currency: "INR", subtotal: 1000, taxAmount: 0, lines: [{ id: "a", description: "Desk", quantity: 10, unitPrice: 100, receivedQty: 10 }] },
    invoicedElsewhere: {}, similarInvoices: [], supplierStatus: "ACTIVE", tolerances: { pricePct: 2.5, qtyPct: 0 }, now: new Date(2026, 5, 2),
  } as unknown as Parameters<typeof threeWayMatch>[0]);
  assert.match(issues.map(i => i.message).join(), /2\.5% is allowed/); // the team still sees it
  assert.deepEqual(issuesForSupplier(issues), ['"Desk": invoiced at 120 but the purchase order price is 100.']);
});

test("a supplier's figures come from what really happened", () => {
  const now = new Date(2027, 0, 2, 12), on = (y: number, m: number, d: number) => new Date(y, m - 1, d), o = (at: Date, amount: number, status = "RECEIVED", due: Date | null = null, arrived: Date | null = null) => ({ at, amount, status, due, arrived, category: null });
  const p = performance([
    o(on(2026, 12, 1), 300, "SENT", on(2026, 12, 20)), o(on(2026, 11, 1), 100, "RECEIVED", on(2026, 11, 10), on(2026, 11, 11)), o(on(2026, 10, 1), 200, "RECEIVED", on(2026, 10, 10), on(2026, 10, 15)), o(on(2025, 6, 1), 400),
  ], [
    { amount: 100, at: on(2026, 11, 12), due: on(2026, 12, 12), paid: on(2026, 12, 2), status: "PAID", overridden: false }, { amount: 200, at: on(2026, 10, 16), due: on(2026, 11, 16), paid: null, status: "APPROVED", overridden: true }, { amount: 50, at: on(2026, 12, 1), due: null, paid: null, status: "REJECTED", overridden: false },
  ], now);
  assert.equal(p.year, 600); assert.equal(p.orders, 3); assert.equal(p.before, 400); assert.deepEqual(p.open, { count: 1, value: 300, late: 1 });
  assert.deepEqual(p.onTime, { pct: 50, of: 2 }); assert.deepEqual(p.clean, { pct: 50, of: 2 }); assert.deepEqual(p.toPay, { count: 1, value: 200, overdue: 1 }); assert.equal(p.payDays, 20); assert.equal(p.months.length, 12);
  const none = performance([], [], now); assert.equal(none.onTime, null); assert.equal(none.average, null); assert.equal(none.payDays, null);
  assert.equal(changeWords(150, 100), "50% more than the year before"); assert.equal(changeWords(900, 100), "9 times the year before"); assert.equal(changeWords(100, 100), "the same as the year before"); assert.equal(changeWords(5, 0), null);
  assert.equal(initials("Nova Systems Pvt Ltd"), "NS"); assert.equal(initials("The Ltd"), "T"); assert.equal(initials("Acme"), "AC"); assert.equal(initials("  "), "?");
});
