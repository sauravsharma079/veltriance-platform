import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelBlocker, needsApproval } from "@/lib/order-change";
import { planRevision } from "@/lib/po-revise";
import { approvalOf, canPrice, hasNoPrice, isDirect, sendBlocker } from "@/lib/order-approval";
import { planPrices } from "@/lib/order-price";
import { mayRelease } from "@/lib/intake/release";
import { daysLate, orderHeadline, orderJourney } from "@/lib/order-journey";

const L = (id: string, quantity: number, unitPrice: number, receivedQty = 0, pricingType = "QUANTITY") => ({ id, description: id, pricingType, quantity, unitPrice, receivedQty });
const now = new Date(2026, 5, 20, 12);
const order = (x: object = {}) => ({ status: "SENT", createdAt: now, issuedAt: now, acknowledgedAt: null, expectedDelivery: null, changeOrderNumber: 0, createdBy: { name: "Pat" }, supplier: { name: "Orchid" }, receipts: [], invoices: [], ...x }) as never;
const err = (r: ReturnType<typeof planRevision>) => ("error" in r ? r.error : "");

test("revision: totals and tax move together; only changed lines are listed", () => {
  const r = planRevision([L("a", 10, 100), L("b", 1, 500)], 270, [{ id: "a", quantity: 20, unitPrice: 100 }, { id: "b", quantity: 1, unitPrice: 500 }]);
  assert.ok(!("error" in r));
  assert.deepEqual(r.changed.map(c => c.id), ["a"]);
  assert.equal(r.subtotal, 2500); assert.equal(r.taxAmount, 450); assert.equal(r.totalAmount, 2950);
});
test("revision: refuses below what arrived, zero, foreign lines and fixed-amount quantities", () => {
  assert.match(err(planRevision([L("a", 10, 1, 6)], 0, [{ id: "a", quantity: 5, unitPrice: 1 }])), /already arrived/);
  assert.equal(err(planRevision([L("a", 10, 1, 6)], 0, [{ id: "a", quantity: 6, unitPrice: 1 }])), "");
  assert.match(err(planRevision([L("a", 10, 1)], 0, [{ id: "a", quantity: 0, unitPrice: 1 }])), /above zero/);
  assert.match(err(planRevision([L("a", 10, 1)], 0, [{ id: "a", quantity: NaN, unitPrice: 1 }])), /above zero/);
  assert.match(err(planRevision([L("a", 10, 1)], 0, [{ id: "z", quantity: 1, unitPrice: 1 }])), /isn't on this order/);
  assert.match(err(planRevision([L("a", 1, 9, 0, "AMOUNT")], 0, [{ id: "a", quantity: 2, unitPrice: 9 }])), /fixed amount/);
});
test("journey: what's next at each point", () => {
  const states = (x: object, inv = true) => orderJourney(order(x), inv, now).map(i => `${i.key}:${i.state}`).join(" ");
  assert.equal(states({ status: "DRAFT", issuedAt: null }), "raised:done sent:now confirmed:next delivered:next paid:next");
  assert.equal(states({}, false), "raised:done sent:done confirmed:now delivered:next");
  assert.equal(states({ status: "ACKNOWLEDGED", acknowledgedAt: now }), "raised:done sent:done confirmed:done delivered:now paid:next");
  assert.equal(states({ status: "RECEIVED", invoices: [{ status: "PAID" }] }), "raised:done sent:done delivered:done paid:done");
  assert.equal(states({ status: "CANCELLED" }), "raised:done sent:done cancelled:stopped");
});
test("late: only for orders still due, after a day's grace", () => {
  const due = (d: number, status = "SENT") => ({ status, expectedDelivery: new Date(now.getTime() - d * 86_400_000) });
  assert.equal(daysLate(due(0.5), now), 0); assert.equal(daysLate(due(3.2), now), 3); assert.equal(daysLate(due(9, "RECEIVED"), now), 0);
  assert.match(orderHeadline(order(due(3.2)), now), /3 days late/);
  assert.equal(orderHeadline(order({ status: "DRAFT", supplier: null }), now), "Choose a supplier, then send it");
});

test("increase limit: 10% above what was approved, to the paisa, and cumulative", () => {
  assert.equal(needsApproval(1000, 1100), false);
  assert.equal(needsApproval(1000, 1100.01), true);
  assert.equal(needsApproval(1000, 900), false);
  assert.equal(needsApproval(1000, 1080 * 1.08), true, "two 8% rises count together");
  assert.equal(needsApproval(0, 1), true);
});
test("cancelling: only before anything arrives or is billed", () => {
  const c = (status: string, received = false, liveInvoices = 0) => cancelBlocker({ status, received, liveInvoices });
  for (const s of ["DRAFT", "SENT", "ACKNOWLEDGED"]) assert.equal(c(s), null);
  assert.match(c("PARTIALLY_RECEIVED", true)!, /already been received/); assert.match(c("SENT", true)!, /already been received/);
  assert.match(c("SENT", false, 1)!, /invoice/); assert.match(c("RECEIVED")!, /finished/); assert.match(c("CANCELLED")!, /already cancelled/);
});

const sent = (status: string | null, x: object = {}) => ({ totalAmount: 100, currency: "INR", approvedTotal: null, changes: [], requisition: status === null ? null : { id: "r", status, requisitionNumber: "REQ-1", totalAmount: 100, currency: "INR", customFieldAnswers: null }, ...x });
test("sending: only once someone has approved what the order is for", () => {
  assert.equal(approvalOf(sent(null)), "needed");
  for (const s of ["APPROVED", "PO_CREATED"]) { assert.equal(approvalOf(sent(s)), "given"); assert.equal(sendBlocker(sent(s)), null); }
  for (const s of ["SUBMITTED", "MANAGER_APPROVAL", "DIRECTOR_APPROVAL", "PROCUREMENT_REVIEW", "FINANCE_APPROVAL"]) assert.equal(approvalOf(sent(s)), "waiting");
  for (const s of ["DRAFT", "REJECTED", "CANCELLED", "SOMETHING_NEW"]) assert.equal(approvalOf(sent(s)), "refused");
  assert.match(sendBlocker(sent(null))!, /ask for approval/); assert.match(sendBlocker(sent("SUBMITTED"))!, /waiting for approval in REQ-1/); assert.match(sendBlocker(sent("REJECTED"))!, /can't be sent/);
  assert.equal(isDirect({ _directOrder: true }), true); assert.equal(isDirect({ size: "L" }), false); assert.equal(isDirect(null), false);
});
test("an order dearer than its request needs someone to agree to that total", () => {
  const o = (x: object) => sent("PO_CREATED", x), over = { totalAmount: 100.02 };
  assert.equal(approvalOf(o({ totalAmount: 100.01 })), "given", "a paisa of rounding"); assert.equal(approvalOf(o({ totalAmount: 60 })), "given");
  assert.equal(approvalOf(o(over)), "needed"); assert.equal(approvalOf(o({ ...over, changes: [{ id: "c" }] })), "waiting");
  assert.equal(approvalOf(o({ ...over, approvedTotal: 100.02 })), "given"); assert.equal(approvalOf(o({ ...over, approvedTotal: 100 })), "needed", "agreed to a lower total");
  assert.equal(approvalOf(o({ currency: "USD" })), "needed", "another currency"); assert.match(sendBlocker(o(over))!, /costs more than REQ-1/);
  assert.equal(approvalOf(sent("REJECTED", { ...over, approvedTotal: 200 })), "refused");
});
test("an order waiting for approval says so, and sending comes after", () => {
  const o = (status: string | null, x: object = {}) => order({ status: "DRAFT", issuedAt: null, ...sent(status, x) });
  const states = (...a: [string | null, object?]) => orderJourney(o(...a), false, now).map(i => `${i.key}:${i.state}`).join(" ");
  const waiting = "raised:done approved:now sent:next confirmed:next delivered:next";
  assert.equal(states("MANAGER_APPROVAL"), waiting); assert.equal(states(null), waiting); assert.equal(states("PO_CREATED", { totalAmount: 200 }), waiting);
  assert.equal(states("PO_CREATED"), "raised:done sent:now confirmed:next delivered:next");
  assert.match(orderHeadline(o("MANAGER_APPROVAL"), now), /^Waiting for approval/); assert.equal(orderHeadline(o(null), now), "Nobody has approved this yet"); assert.match(orderHeadline(o("PO_CREATED", { totalAmount: 200 }), now), /^Costs more/);
});
test("an order without a price can't go out, and can be given one", () => {
  const req = { id: "r", status: "PO_CREATED", requisitionNumber: "REQ-1", totalAmount: 0, currency: "INR", customFieldAnswers: null }, free = sent("PO_CREATED", { totalAmount: 0, requisition: req });
  assert.equal(approvalOf(free), "given"); assert.match(sendBlocker(free)!, /no price yet/); assert.ok(canPrice(free)); assert.ok(!hasNoPrice({}), "not known isn't nothing");
  assert.equal(orderHeadline(order({ status: "DRAFT", issuedAt: null, ...free }), now), "Needs a price before it can be sent");
  assert.ok(!canPrice(sent("PO_CREATED", { requisition: { ...req, customFieldAnswers: { _directOrder: true } } })), "its exact total was approved"); assert.ok(!canPrice(sent("MANAGER_APPROVAL"))); assert.ok(canPrice(sent(null)));
  assert.equal(approvalOf({ ...free, totalAmount: 5000 }), "needed", "the real price has to be agreed to");
  const lines = [{ id: "a", quantity: 10, lineTotal: 0, taxRate: 0.18 }, { id: "b", quantity: 1, lineTotal: 500, taxRate: 0 }];
  assert.deepEqual(planPrices(lines, 90, [{ id: "a", unitPrice: 100 }]), { set: [{ id: "a", unitPrice: 100, lineTotal: 1000 }], subtotal: 1500, taxAmount: 270, totalAmount: 1770 });
  for (const p of [[], [{ id: "a", unitPrice: 0 }], [{ id: "b", unitPrice: 9 }], [{ id: "z", unitPrice: 9 }], [{ id: "a", unitPrice: 1 }, { id: "a", unitPrice: 2 }]]) assert.ok("error" in planPrices(lines, 0, p));
  const held = { totalAmount: 1000, requisition: { totalAmount: 0 }, lineItems: [{ lineTotal: 1000 }] }; assert.ok(!mayRelease(held)); assert.ok(mayRelease({ ...held, approvedTotal: 1000 })); assert.ok(!mayRelease({ ...held, approvedTotal: 900 }));
});
