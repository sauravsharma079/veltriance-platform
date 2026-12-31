import { test } from "node:test";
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
