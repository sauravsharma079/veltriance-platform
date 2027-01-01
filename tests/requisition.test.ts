import { leftToRequester } from "@/lib/approval-matrix";
import { test } from "node:test";
import assert from "node:assert/strict";
import { canDecide, canSeeRequisition, currentStage } from "@/lib/requisition-access";
import { headline, journey } from "@/lib/requisition-journey";
import { age, money } from "@/lib/format";
import { approvalOf } from "@/lib/order-approval";
import { boughtAs, priceNow, spentOn } from "@/lib/request-amount";

const step = (sequence: number, stepType: string, approverId: string | null, status = "PENDING", x: object = {}) => ({ id: `${sequence}${approverId}`, sequence, stepType, approverId, status, stepLabel: null, approverMode: "ANY", comment: null, decidedAt: null, approver: approverId ? { name: approverId } : null, ...x }) as never;
const req = (x: object = {}) => ({ status: "MANAGER_APPROVAL", createdAt: new Date(), submittedAt: new Date(), requireSourcing: false, sourcingEventId: null, requestor: { name: "Asha" }, approvalSteps: [], purchaseOrders: [], ...x }) as never;
const po = (status: string, x: object = {}) => ({ id: "p1", poNumber: "PO-1", status, expectedDelivery: null, supplier: { name: "Orchid" }, ...x });
const u = (id: string, role = "APPROVER") => ({ id, role });

test("visibility: owner, buyers and approvers only", () => {
  const r = { requestorId: "owner", approvalSteps: [step(1, "MANAGER", "ravi"), step(2, "FINANCE", null)] };
  assert.ok(canSeeRequisition(r, u("owner", "REQUESTOR"), []));
  assert.ok(canSeeRequisition(r, u("x", "PROCUREMENT"), []));
  assert.ok(canSeeRequisition(r, u("ravi"), []));
  assert.ok(canSeeRequisition(r, u("cover"), ["ravi"]), "covering for the approver");
  assert.ok(!canSeeRequisition(r, u("nosy", "REQUESTOR"), []));
  assert.ok(!canSeeRequisition(r, u("nosy"), []), "an approver on nothing here");
});
test("deciding: only the current stage, every parallel approver, and delegates", () => {
  const steps = [step(1, "MANAGER", "ravi"), step(1, "MANAGER", "mei"), step(2, "MANAGER", "later")];
  const of = (approvalSteps: ReturnType<typeof step>[]) => ({ requestorId: "owner", approvalSteps });
  assert.equal(currentStage(steps).length, 2);
  assert.ok(!canDecide(of(steps), u("owner", "ADMIN"), []), "not your own, even as an Admin");
  assert.ok(!canDecide(of(steps), u("owner"), ["mei"]), "nor by covering for the approver");
  assert.ok(canDecide(of(steps), u("boss", "ADMIN"), []));
  assert.ok(canDecide(of(steps), u("mei"), []), "second parallel approver");
  assert.ok(canDecide(of(steps), u("cover", "REQUESTOR"), ["mei"]));
  assert.ok(!canDecide(of(steps), u("later"), []), "not their turn yet");
  assert.ok(!canDecide(of([]), u("boss", "ADMIN"), []));
});
test("a sole Admin may decide their own only while nobody else could", () => {
  const left = (stage: ReturnType<typeof step>[], others: { id: string; role: string }[], mode = "ANY") => leftToRequester(stage.map(s => Object.assign({}, s, { approverMode: mode })) as never[], others, "me").length;
  assert.equal(left([step(1, "MANAGER", null)], []), 1);
  assert.equal(left([step(1, "MANAGER", null)], [u("a")]), 0, "an approver can");
  assert.equal(left([step(1, "FINANCE", null)], [u("a")]), 1, "an approver can't do an Admin's step");
  assert.equal(left([step(1, "FINANCE", null)], [u("a", "ADMIN")]), 0);
  assert.equal(left([step(1, "CUSTOM", "a"), step(1, "CUSTOM", "gone")], [u("a")]), 0, "one other is enough");
  assert.equal(left([step(1, "CUSTOM", "a"), step(1, "CUSTOM", "gone")], [u("a")], "ALL"), 1, "everyone is needed, and one can't");
  assert.equal(left([], []), 0);
});
test("journey: whose turn, then what's to come", () => {
  const r = req({ approvalSteps: [step(1, "MANAGER", "Ravi", "APPROVED", { decidedAt: new Date(), comment: "ok" }), step(2, "FINANCE", "Mei"), step(2, "FINANCE", "Tom")] });
  assert.equal(headline(r), "Waiting for Mei or Tom to approve");
  assert.deepEqual(journey(r, { orders: true, sourcing: true }).map(i => i.state), ["done", "done", "now", "next", "next"]);
});
test("journey: rejection stops there and carries the reason", () => {
  const j = journey(req({ status: "REJECTED", approvalSteps: [step(1, "MANAGER", "Ravi", "REJECTED", { comment: "Too many" }), step(2, "FINANCE", null, "SKIPPED")] }), { orders: true, sourcing: true });
  assert.equal(j.length, 2); assert.equal(j[1].state, "stopped"); assert.equal(j[1].quote, "Too many");
});
test("journey: several orders, part delivered, links only for those who can open them", () => {
  const r = req({ status: "PO_CREATED", purchaseOrders: [po("RECEIVED"), po("DRAFT", { id: "p2", poNumber: "PO-2", supplier: null })] });
  const j = journey(r, { orders: false, sourcing: false });
  assert.deepEqual(j.map(i => i.state), ["done", "done", "now", "now"]);
  assert.match(j[2].detail!, /choosing a supplier/); assert.match(j[3].detail!, /Partly delivered/);
  assert.ok(j.every(i => !i.href));
  assert.equal(headline(req({ status: "PO_CREATED", purchaseOrders: [po("CLOSED")] })), "Delivered");
  assert.equal(headline(req({ status: "APPROVED", requireSourcing: true })), "Approved. Suppliers are being asked to quote");
});
test("format", () => {
  assert.equal(money(720000, "INR"), "₹7,20,000");
  assert.equal(money(12.5, "NOPE!"), "NOPE! 12.5");
  const now = new Date(2026, 0, 3, 12);
  assert.equal(age(new Date(2026, 0, 3, 11), now), "1 hour"); assert.equal(age(new Date(2026, 0, 1), now), "2 days");
});

// ─── What a request costs once it's bought ───────────────────────────────────

const bought = (totalAmount: number, over: object = {}) => ({ status: "SENT", totalAmount, taxAmount: 0, currency: "INR", _count: { lineItems: 1 }, ...over });
const asked = (over: object = {}) => ({ totalAmount: 0, taxAmount: 0, currency: "INR", sourcingEventId: null as string | null, purchaseOrders: [] as ReturnType<typeof bought>[], _count: { lineItems: 1 }, ...over });

test("a request sent out without a price shows what its order came to", () => {
  assert.deepEqual(priceNow(asked({ sourcingEventId: "e", purchaseOrders: [bought(168800)] })), { amount: 168800, tax: 0, currency: "INR", from: "orders" });
  assert.equal(priceNow(asked({ sourcingEventId: "e" })).amount, 0);
});
test("a chosen quote is the price until there's an order", () => {
  const award = { supplier: "Acme", onboarding: true, amount: 500, currency: "INR", lines: [] };
  assert.deepEqual([priceNow(asked(), award).amount, priceNow(asked(), award).from], [500, "quote"]);
  assert.equal(priceNow(asked({ sourcingEventId: "e", purchaseOrders: [bought(450)] }), award).amount, 450);
  assert.match(headline(req({ status: "APPROVED", requireSourcing: true, award })), /Acme was chosen, and the order is raised once they're approved/);
  assert.equal(journey(req({ status: "APPROVED", requireSourcing: true, award }), { orders: false, sourcing: false }).find(i => i.key === "quotes")!.state, "done");
});
test("split orders add up, and cancelled ones, part orders and mixed currencies don't mislead", () => {
  const two = { totalAmount: 900, _count: { lineItems: 2 } };
  assert.equal(priceNow(asked({ ...two, purchaseOrders: [bought(400), bought(600.1)] })).amount, 1000.1);
  assert.equal(priceNow(asked({ ...two, purchaseOrders: [bought(400)] })).amount, 900); // the rest isn't ordered yet
  assert.equal(priceNow(asked({ totalAmount: 900, purchaseOrders: [bought(400, { status: "CANCELLED" })] })).amount, 900);
  assert.equal(priceNow(asked({ ...two, purchaseOrders: [bought(400), bought(5, { currency: "USD" })] })).amount, 900);
  assert.equal(priceNow(asked({ purchaseOrders: [bought(0)] })).from, "request");
});
test("each item finds the line it became, even when the buyer reworded it", () => {
  const l = (description: string, unitPrice: number) => ({ description, quantity: 1, unitPrice, lineTotal: unitPrice });
  const d = (...n: string[]) => n.map(description => ({ description }));
  assert.equal(boughtAs(d("Professional Services"), [l("Consulting for project XYZ", 7)])[0]?.unitPrice, 7);
  assert.deepEqual(boughtAs(d("A", "B"), [l("b", 2), l("a", 1)]).map(x => x?.unitPrice), [1, 2]);
  assert.deepEqual(boughtAs(d("Pen", "Pen"), [l("Pen", 1), l("Pen", 2)]).map(x => x?.unitPrice), [1, 2]);
  assert.deepEqual(boughtAs(d("A", "B"), [l("A", 1)]).map(x => x?.unitPrice ?? null), [1, null]);
});
test("showing the order's price doesn't change what was approved", () => {
  const order = { totalAmount: 168800, currency: "INR", approvedTotal: null, changes: [], requisition: { status: "PO_CREATED", requisitionNumber: "REQ-1", totalAmount: 0, currency: "INR", customFieldAnswers: null } };
  assert.equal(approvalOf(order), "needed");
});
test("looking for split purchases, a request counts for what it really came to", () => {
  assert.deepEqual(spentOn(asked({ sourcingEventId: "e", purchaseOrders: [bought(3000)] })), { asked: 3000, amount: 3000, currency: "INR" });
  assert.deepEqual(spentOn(asked({ totalAmount: 6000, purchaseOrders: [bought(4800)] })), { asked: 6000, amount: 6000, currency: "INR" }); // approved as a big one
  assert.deepEqual(spentOn(asked({ totalAmount: 3000, purchaseOrders: [bought(5200)] })), { asked: 3000, amount: 5200, currency: "INR" }); // grew later
  assert.equal(spentOn(asked()).amount, 0);
});
