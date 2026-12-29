import { test } from "node:test";
import assert from "node:assert/strict";
import { threeWayMatch, type MatchInput } from "../lib/invoice-match";
import { sniffFile } from "../lib/supabase/storage";
import { daysOverdue, dueFromTerms, invoiceHeadline, invoiceJourney, mayAttach } from "../lib/invoice-rules";

const line = { poLineId: "l1", description: "Laptop", quantity: 2, unitPrice: 100, lineTotal: 200 };
const run = (inv: Partial<MatchInput["invoice"]> = {}, po: object = {}, more: Partial<MatchInput> = {}) => {
  const i = { supplierId: "s", currency: "INR", invoiceDate: new Date(), subtotal: 200, taxAmount: 0, totalAmount: 200, lines: [line], ...inv };
  const r = threeWayMatch({ invoice: { ...i, totalAmount: inv.totalAmount ?? i.subtotal + i.taxAmount }, po: { supplierId: "s", currency: "INR", status: "SENT", subtotal: 200, taxAmount: 0, lines: [{ id: "l1", description: "Laptop", quantity: 2, unitPrice: 100, receivedQty: 2 }], ...po }, invoicedElsewhere: {}, similarInvoices: [], tolerances: { pricePct: 2, qtyPct: 0 }, supplierStatus: "ACTIVE", ...more });
  return { status: r.status, codes: r.issues.map(x => x.code).join(), review: r.issues.some(x => x.review) };
};

test("tax nobody agreed to is never waved through", () => {
  assert.deepEqual(run(), { status: "MATCHED", codes: "", review: false });
  assert.deepEqual(run({ taxAmount: 180 }), { status: "MATCHED", codes: "TAX_NOT_ON_ORDER", review: true });
  assert.deepEqual(run({ taxAmount: 36 }, { taxAmount: 36 }), { status: "MATCHED", codes: "", review: false });
  assert.equal(run({ taxAmount: 60 }, { taxAmount: 36 }).codes, "TAX_HIGHER");
  assert.equal(run({ taxAmount: 36 }, { taxAmount: 36 }, { taxElsewhere: 36 }).status, "EXCEPTION");
  const half = { lines: [{ ...line, quantity: 1, lineTotal: 100 }], subtotal: 100 };
  assert.deepEqual(run({ ...half, taxAmount: 30 }, { taxAmount: 36 }), { status: "MATCHED", codes: "TAX_RATE", review: true });
  assert.equal(run({ ...half, taxAmount: 18 }, { taxAmount: 36 }, { taxElsewhere: 18, invoicedElsewhere: { l1: 1 } }).codes, "");
});

test("the same order line billed twice on one invoice is caught, and so is a price on something free", () => {
  assert.equal(run({ lines: [line, line], subtotal: 400 }).codes, "OVER_INVOICED");
  assert.equal(run({ lines: [{ ...line, quantity: 1, lineTotal: 100 }, { ...line, quantity: 1, lineTotal: 100 }] }).status, "MATCHED");
  const free = { lines: [{ id: "l1", description: "Laptop", quantity: 2, unitPrice: 0, receivedQty: 2 }] };
  assert.equal(run({}, free).codes, "PRICE_HIGHER");
  assert.equal(run({ lines: [{ ...line, unitPrice: 0, lineTotal: 0 }], subtotal: 0 }, free).status, "MATCHED");
});

test("due dates from terms, and overdue by whole days", () => {
  const d = new Date("2026-12-01"), at = (t: string | null) => dueFromTerms(d, t)?.toISOString().slice(0, 10) ?? null;
  assert.equal(at("Net 30"), "2026-12-31"); assert.equal(at("2/10 net 45"), "2027-01-15"); assert.equal(at("30 days"), "2026-12-31"); assert.equal(at("Due on receipt"), "2026-12-01");
  for (const t of [null, "", "50% advance, rest in 30 days", "Net 9999", "Internet 30"]) assert.equal(at(t), null, String(t));
  const now = new Date("2026-12-10T23:00:00Z");
  assert.equal(daysOverdue({ status: "APPROVED", dueDate: new Date("2026-12-10") }, now), 0);
  assert.equal(daysOverdue({ status: "APPROVED", dueDate: new Date("2026-12-07") }, now), 3);
  assert.equal(daysOverdue({ status: "PAID", dueDate: new Date("2026-12-07") }, now), 0);
});

test("headline and progress agree", () => {
  const now = new Date("2026-12-10"), i = { status: "EXCEPTION", source: "SUPPLIER", createdAt: now, createdBy: { name: "Pat" }, supplier: { name: "Orchid" }, dueDate: null, approvedAt: null, approvedBy: null, overridden: false, paidAt: null, paymentReference: null, rejectionReason: null, problems: 1 };
  const s = (x: object) => invoiceJourney({ ...i, ...x }, now).map(j => `${j.key}:${j.state}`).join(" ");
  assert.equal(s({}), "in:done check:now ok:next paid:next"); assert.match(invoiceHeadline(i), /one thing/); assert.match(invoiceJourney(i, now)[0].detail!, /Orchid/);
  assert.equal(s({ status: "MATCHED" }), "in:done check:done ok:now paid:next"); assert.equal(s({ status: "APPROVED" }), "in:done check:done ok:done paid:now");
  assert.equal(s({ status: "PAID", paidAt: now }), "in:done check:done ok:done paid:done"); assert.equal(s({ status: "REJECTED" }), "in:done rejected:stopped");
  assert.match(invoiceHeadline({ ...i, status: "APPROVED" }), /automatically/); assert.match(invoiceHeadline({ ...i, status: "APPROVED", approvedBy: "Kim" }), /Approved by Kim/);
});

test("originals: judged by content, and fixed once decided", () => {
  const b = (...x: number[]) => new Uint8Array(x), text = (s: string) => new TextEncoder().encode(s);
  assert.equal(sniffFile(text("%PDF-1.7"))?.ext, "pdf"); assert.equal(sniffFile(b(0xff, 0xd8, 0xff, 0xe0))?.ext, "jpg"); assert.equal(sniffFile(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext, "png");
  for (const x of ["", "<html><script>", "%PD", "<svg xmlns"]) assert.equal(sniffFile(text(x)), null, x);
  assert.ok(mayAttach({ status: "MATCHED", hasFile: true })); assert.ok(mayAttach({ status: "PAID", hasFile: false }));
  for (const s of ["APPROVED", "PAID", "REJECTED"]) assert.equal(mayAttach({ status: s, hasFile: true }), false); assert.equal(mayAttach({ status: "REJECTED", hasFile: false }), false);
});
