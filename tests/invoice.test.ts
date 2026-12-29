import { test } from "node:test";
import assert from "node:assert/strict";
import { threeWayMatch, type MatchInput } from "../lib/invoice-match";
import { readSchema, toForm } from "../lib/invoice-read";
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

const order = { poNumber: "PO-2026-0007", supplierName: "Orchid Furniture Pvt Ltd", currency: "INR", lines: [{ id: "d", description: "Standing desk" }, { id: "c", description: "Chair" }] };
const reading = (o: object = {}) => toForm(readSchema.parse({ kind: "invoice", invoiceNumber: "OF-1", invoiceDate: "2026-12-01", dueDate: null, currency: "INR", supplierName: "Orchid Furniture", orderNumber: "PO-2026-0007", tax: 36, total: 236, lines: [{ description: "Desk", quantity: 2, unitPrice: 100, amount: 200, orderLine: 1 }], unsure: [], ...o }), order, new Date("2026-12-29"));
const notesOf = (o: object) => { const r = reading(o); assert.ok(r.ok); return r.notes.join("|"); };

test("a clean AI reading fills the form without a fuss", () => {
  assert.deepEqual(reading(), { ok: true, number: "OF-1", date: "2026-12-01", due: "", tax: "36", total: "236", items: [{ poLineId: "d", description: "Desk", q: "2", p: "100" }], notes: [] });
  const r = reading({ total: "1,23,456.50", lines: [{ description: "Delivery", quantity: 1, unitPrice: null, amount: 50, orderLine: null }] });
  assert.ok(r.ok); assert.equal(r.total, "123456.5"); assert.deepEqual(r.items, [{ poLineId: null, description: "Delivery", q: "1", p: "50" }]);
});

test("what the AI got wrong, or couldn't read, is left blank or pointed out", () => {
  assert.equal(reading({ kind: "credit_note" }).ok, false); assert.equal(reading({ kind: "other" }).ok, false);
  const bad = reading({ invoiceNumber: null, invoiceDate: "2026-02-31", total: "12 or 13", dueDate: "soon" });
  assert.ok(bad.ok); assert.deepEqual([bad.number, bad.date, bad.total, bad.due], ["", "", "", ""]); assert.match(bad.notes.join(), /invoice number, invoice date and total/);
  assert.match(notesOf({ supplierName: "Lotus Traders Ltd" }), /Lotus Traders Ltd, but this order is with Orchid/);
  assert.match(notesOf({ orderNumber: "PO-2026-0009" }), /PO-2026-0009, but you chose/); assert.equal(notesOf({ orderNumber: "po 2026 0007" }), "");
  assert.match(notesOf({ currency: "USD" }), /in USD/); assert.match(notesOf({ several: true }), /more than one/); assert.match(notesOf({ invoiceDate: "2027-03-01" }), /future/);
  assert.match(notesOf({ unsure: ["date", "nonsense"] }), /closely at the invoice date$/);
  const l = { description: "Desk", quantity: 2, unitPrice: 100, amount: 200, orderLine: 1 };
  assert.match(notesOf({ lines: [{ ...l, amount: 250 }] }), /doesn't come to the 250/);
  assert.match(notesOf({ lines: [l, { ...l, description: "Discount", quantity: 1, unitPrice: -5, amount: -5, orderLine: null }] }), /discount or credit/);
  assert.match(notesOf({ lines: [l, { ...l, quantity: null }] }), /all of the items/);
});

test("one order item billed twice is added up at the same price and kept apart at another", () => {
  const l = { description: "Desk", quantity: 2, unitPrice: 100, amount: 200, orderLine: 1 };
  const a = reading({ lines: [l, { ...l, quantity: 1, amount: 100 }] }), b = reading({ lines: [l, { ...l, unitPrice: 120, amount: 240 }, { ...l, orderLine: 9 }, { ...l, orderLine: 1.5 }] });
  assert.ok(a.ok && b.ok); assert.deepEqual(a.items.map(i => [i.poLineId, i.q]), [["d", "3"]]); assert.deepEqual(b.items.map(i => i.poLineId), ["d", null, null, null]);
});
