import { test } from "node:test";
import assert from "node:assert/strict";
import { changeSummary } from "@/lib/change-words";
import { guideFor } from "@/lib/assistant/guide";
import { understand } from "@/lib/assistant/understand";
import { menuFor } from "@/lib/nav";
import { cancelBlocker } from "@/lib/order-change";
import { canVoid, stateOf, tooMuchBilled } from "@/lib/receipts";

test("a receipt says whether it finished the order, and being voided comes first", () => {
  assert.equal(stateOf({ complete: true, voidedAt: null }), "FULL");
  assert.equal(stateOf({ complete: false, voidedAt: null }), "PARTIAL");
  assert.equal(stateOf({ complete: true, voidedAt: new Date() }), "VOIDED");
});

test("who can void a receipt, and when nobody can", () => {
  const r = { voidedAt: null, orderStatus: "RECEIVED", receivedById: "asker" };
  for (const me of [{ id: "asker", role: "REQUESTOR" }, { id: "b", role: "PROCUREMENT" }, { id: "a", role: "ADMIN" }]) assert.equal(canVoid(r, me), null);
  assert.equal(canVoid(r, { id: "x", role: "APPROVER" })?.who, true);
  assert.match(canVoid({ ...r, orderStatus: "CLOSED" }, { id: "a", role: "ADMIN" })!.why, /closed/);
  assert.match(canVoid({ ...r, voidedAt: new Date() }, { id: "a", role: "ADMIN" })!.why, /already voided/);
});

test("a receipt can't be voided from under an invoice that's approved for payment", () => {
  const bill = (number: string, quantity: number, poLineId = "l1") => ({ number, lines: [{ poLineId, quantity }] });
  assert.deepEqual(tooMuchBilled([{ id: "l1", received: 0 }], [bill("INV-1", 4)], 0, ["l1"]), ["INV-1"]);
  assert.deepEqual(tooMuchBilled([{ id: "l1", received: 4 }], [bill("INV-1", 4)], 0, ["l1"]), [], "the rest still covers it");
  assert.deepEqual(tooMuchBilled([{ id: "l1", received: 0 }], [bill("INV-2", 4, "l2")], 0, ["l1"]), [], "another item's invoice");
  assert.deepEqual(tooMuchBilled([{ id: "l1", received: 4 }], [bill("INV-1", 3), bill("INV-3", 2)], 0, ["l1"]), ["INV-1", "INV-3"], "together they are too much");
});

test("a change order says only what would be different", () => {
  const po = { currency: "INR", paymentTerms: "Net 30", deliveryAddress: null, notes: null, expectedDelivery: new Date("2027-02-01"), lineItems: [{ id: "a", description: "Chairs", quantity: 10, unitPrice: 500 }, { id: "b", description: "Desks", quantity: 2, unitPrice: 9000 }] };
  const same = { lineItems: [{ id: "a", quantity: 10, unitPrice: 500 }, { id: "b", quantity: 2, unitPrice: 9000 }], paymentTerms: "Net 30", deliveryAddress: "", notes: "" };
  assert.deepEqual(changeSummary(po, same), []);
  const out = changeSummary(po, { ...same, lineItems: [{ id: "a", quantity: 8, unitPrice: 500 }, { id: "b", quantity: 2, unitPrice: 9500 }], deliveryAddress: "Dock 4", expectedDelivery: null });
  assert.equal(out.length, 4); assert.equal(out[0], "Chairs: quantity 10 to 8"); assert.match(out[1], /^Desks: price .*9,000.* to .*9,500/); assert.equal(out[2], "Deliver to: Dock 4"); assert.equal(out[3], "Due: no date");
});

test("an order that has something received can't be cancelled, and says what to do instead", () => {
  assert.match(cancelBlocker({ status: "PARTIALLY_RECEIVED", received: true, liveInvoices: 0 })!, /void the receipt/);
  assert.equal(cancelBlocker({ status: "SENT", received: false, liveInvoices: 0 }), null);
  assert.ok(cancelBlocker({ status: "ACKNOWLEDGED", received: false, liveInvoices: 1 }));
});

test("everyone finds Inventory under Orders", () => {
  for (const role of ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] as const) assert.ok(menuFor(role, ["INTAKE_TO_PO"]).find(a => a.label === "Orders")!.pages.some(p => p.href === "/inventory"), role);
  assert.ok(!menuFor("ADMIN", ["SUPPLIER_RISK"]).some(a => a.pages.some(p => p.href === "/inventory")));
});

test("the assistant knows receipts from orders", () => {
  const at = (q: string) => { const a = understand(q); return [a.act, a.area, a.view]; };
  assert.deepEqual(at("Show the latest receipts"), ["show", "inventory", undefined]);
  assert.deepEqual(at("Which receipts were voided?"), ["show", "inventory", "voided"]);
  assert.deepEqual(at("show partially received receipts"), ["show", "inventory", "part"]);
  assert.deepEqual(at("Where is GR-100001?"), ["show", "inventory", undefined]);
  assert.deepEqual(at("Which orders are late?"), ["show", "orders", "late"]);
  assert.equal(understand("How do I void a receipt?").area, "inventory");
  assert.equal(understand("buy 10 receipt printers").act, "buy");
  const asker = { role: "REQUESTOR", modules: ["INTAKE_TO_PO"] }, buyer = { role: "PROCUREMENT", modules: ["INTAKE_TO_PO"] };
  assert.match(guideFor("inventory", "how do i void a receipt?", asker)!.steps!.join(" "), /Void this receipt/);
  assert.match(guideFor("orders", "how do i change or cancel an order?", asker)!.steps!.join(" "), /Procurement agrees first/);
  assert.match(guideFor("orders", "how do i change or cancel an order?", buyer)!.steps!.join(" "), /Create change order/);
  assert.match(guideFor("orders", "can i create an order without a request?", buyer)!.text, /^No\./);
});
