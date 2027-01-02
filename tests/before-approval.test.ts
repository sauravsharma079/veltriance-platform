import assert from "node:assert/strict";
import { test } from "node:test";
import { askedAt, FIRST, needsSettling, settingUp, statusOf, withApprovers } from "../lib/before-approval";
import { PART_QUOTED } from "../lib/part-quotes";
import { comparison } from "../lib/quote-facts";
import { priceNow } from "../lib/request-amount";
import { headline, journey } from "../lib/requisition-journey";
import { requestStage, sourcingJourney } from "../lib/sourcing-rules";
import { openedAt, timing } from "../lib/step-times";
import { stretchesOf } from "../lib/home-requests";

const planned = [{ title: "Manager approval", who: "Lena", seq: 1, kind: "MANAGER|" }, { title: "Finance approval", who: "an admin", seq: 2, kind: "FINANCE|" }];
const t0 = new Date("2027-01-04T09:00:00Z"), t1 = new Date("2027-01-08T09:00:00Z");
const waiting = { [FIRST]: { state: "waiting", planned, choice: [] } }, done = (x = {}) => ({ [FIRST]: { state: "done", opened: t1.toISOString(), planned, choice: [], ...x } });
const req = (x: object = {}) => ({ status: "SUBMITTED", createdAt: t0, submittedAt: t0, requireSourcing: true, sourcingEventId: "e", requestor: { name: "Tomas" }, approvalSteps: [], purchaseOrders: [], customFieldAnswers: waiting, ...x }) as never;
const step = (sequence: number, stepType: string, status = "PENDING", decidedAt: Date | null = null) => ({ id: `s${sequence}`, stepType, stepLabel: null, sequence, status, approverMode: "ANY", comment: null, decidedAt, approver: { name: "Lena" } });
const links = { orders: true, sourcing: true }, keys = (r: never) => journey(r, links).map(i => `${i.key}:${i.state}`), pending = { id: "n", name: "Nova", status: "PENDING_APPROVAL", portalInvitedAt: null, portalSubmittedAt: null };

test("only quotes or a supplier nobody has approved hold a request back from its approvers", () => {
  assert.equal(needsSettling({ requireSourcing: false, newSuppliers: 0 }), false);
  assert.ok(needsSettling({ requireSourcing: true, newSuppliers: 0 })); assert.ok(needsSettling({ requireSourcing: false, newSuppliers: 1 }));
  const w = { status: "SUBMITTED", customFieldAnswers: waiting }, old = { status: "SUBMITTED", customFieldAnswers: null };
  assert.ok(settingUp(w) && !withApprovers(w)); assert.ok(!settingUp(old) && withApprovers(old), "one from before this is with its approvers");
  assert.equal(statusOf(w), "SETTING_UP"); assert.equal(statusOf(old), "SUBMITTED"); assert.ok(withApprovers({ status: "MANAGER_APPROVAL", customFieldAnswers: done() }));
});

test("quotes, then onboarding, then the approvals, then the order", () => {
  assert.deepEqual(keys(req()), ["raised:done", "quotes:now", "onboard-maybe:next", "planned0:next", "planned1:next", "order:next", "delivery:next"]);
  const won = { award: { supplier: "Nova", onboarding: true } };
  assert.deepEqual(keys(req(won)).slice(0, 4), ["raised:done", "quotes:done", "onboard-award:now", "planned0:next"]);
  assert.deepEqual(keys(req({ customFieldAnswers: done({ quoted: ["l"] }), status: "MANAGER_APPROVAL", award: { supplier: "Nova", onboarding: false }, approvalSteps: [step(1, "MANAGER"), step(2, "FINANCE")] })).slice(0, 4), ["raised:done", "quotes:done", "s1:now", "s2:next"]);
  assert.deepEqual(keys(req({ requireSourcing: false, sourcingEventId: null, suppliers: [pending] })).slice(0, 3), ["raised:done", "onboard-n:now", "planned0:next"], "a supplier they named comes first too");
  const stages = (x: object) => journey(req(x), links).filter(i => i.key === "quotes" || i.key.startsWith("onboard-")).map(i => i.stage), fresh = { ...pending, status: "ACTIVE", approvedAt: t1 };
  assert.deepEqual(stages(won), ["quotes", "winner"], "the winner is onboarded after the quotes"); assert.deepEqual(stages({ suppliers: [pending] }).slice(0, 2), ["quotes", "quotes"], "one they named, while the others quote");
  assert.deepEqual(stages({ status: "MANAGER_APPROVAL", customFieldAnswers: done({ quoted: ["l"] }), suppliers: [fresh], lineItems: [{ itemType: "GOODS", id: "l", supplierId: "n" }], approvalSteps: [step(1, "MANAGER")] }), ["quotes", "winner"]);
});

test("a request approved before quotes came first keeps the order it went in", () => {
  const k = keys(req({ status: "APPROVED", customFieldAnswers: null, approvalSteps: [step(1, "MANAGER", "APPROVED", t1)] }));
  assert.deepEqual(k.slice(0, 3), ["raised:done", "s1:done", "quotes:now"]);
});

test("the home page shows the parts in the order they happen", () => {
  assert.deepEqual(stretchesOf(journey(req(), links)).map(s => s.key), ["quotes", "supplier", "approval", "order", "delivery"]);
  assert.deepEqual(stretchesOf(journey(req({ status: "APPROVED", customFieldAnswers: null, approvalSteps: [step(1, "MANAGER", "APPROVED", t1)] }), links)).map(s => s.key).slice(0, 2), ["approval", "quotes"]);
});

test("the top line says what it's waiting for, and what comes after", () => {
  const q = (status: string) => ({ quotes: { status, asked: 3, received: 1, due: null } });
  assert.equal(headline(req(q("OPEN"))), "Waiting for suppliers to quote. Then it goes for approval");
  assert.equal(headline(req(q("EVALUATION"))), "Procurement is choosing a quote. Then it goes for approval");
  assert.equal(headline(req({ award: { supplier: "Nova", onboarding: true } })), "Waiting for Nova to be approved as a supplier. Then it goes for approval");
  assert.equal(headline(req({ requireSourcing: false, sourcingEventId: null, suppliers: [pending], customFieldAnswers: { [FIRST]: { state: "waiting", planned: [], choice: [] } } })), "Waiting for Nova to be approved as a supplier. Then it's ordered");
  assert.equal(headline(req({ status: "APPROVED", customFieldAnswers: done() })), "Approved. The order is being raised");
});

test("quotes that were called off don't hold anything up", () => {
  const r = req({ status: "MANAGER_APPROVAL", requireSourcing: false, customFieldAnswers: done({ calledOff: true }), approvalSteps: [step(1, "MANAGER")] }), q = journey(r, links).find(i => i.key === "quotes")!;
  assert.equal(q.state, "done"); assert.match(q.detail!, /cancelled/); assert.equal(headline(r), "Waiting for Lena to approve");
});

test("cancelled while waiting, it shows nothing that never happened", () => assert.deepEqual(keys(req({ status: "CANCELLED" })), ["raised:done", "cancelled:stopped"]));

test("an approver's time starts when they were asked", () => {
  const r = { submittedAt: t0, customFieldAnswers: done(), approvalSteps: [step(1, "MANAGER")] };
  assert.equal(askedAt(r)!.getTime(), t1.getTime()); assert.equal(openedAt(r, 1)!.getTime(), t1.getTime()); assert.equal(askedAt({ submittedAt: t0 })!.getTime(), t0.getTime());
  const usual = new Map([["MANAGER|", 36e5], ["FINANCE|", 36e5]]);
  assert.equal(timing(journey(req(), links), usual).likely, null, "nobody can say when quotes will be settled");
});

test("the price is the quote's as soon as one is chosen, and only once", () => {
  const award = { supplier: "Nova", onboarding: true, amount: 900, currency: "INR", lines: [] }, r = (x: object) => ({ status: "SUBMITTED", totalAmount: 1000, taxAmount: 0, currency: "INR", sourcingEventId: "e", customFieldAnswers: waiting, purchaseOrders: [], _count: { lineItems: 2 }, ...x });
  assert.equal(priceNow(r({}), award).amount, 900);
  assert.equal(priceNow(r({ customFieldAnswers: { ...waiting, [PART_QUOTED]: 400 } }), award).amount, 1500, "600 for the rest, and 900 quoted");
  assert.deepEqual(priceNow(r({ totalAmount: 1500, customFieldAnswers: { ...done({ quoted: ["l"] }), [PART_QUOTED]: 900 } }), award), { amount: 1500, tax: 0, currency: "INR", from: "request" });
});

test("approvers see how the chosen quote compares", () => {
  const b = (...t: number[]) => t.map((total, i) => ({ id: String(i), total }));
  assert.deepEqual(comparison(b(5), "0", "INR").map(f => f.warn), [true]); assert.match(comparison(b(5, 7), "0", "INR")[0].text, /lowest of 2/); assert.match(comparison(b(5, 7, 6), "1", "INR")[0].text, /2 of 3 quotes were lower/); assert.deepEqual(comparison(b(5), "9", "INR"), []);
});

test("a request for quotes says what its request is waiting for", () => {
  const e = (stage: string | null, x = {}) => sourcingJourney({ status: "AWARDED", createdAt: t0, deadline: t0, owner: { name: "Ravi" }, items: 1, invites: [{ id: "i", name: "Nova", status: "SUBMITTED", invitedAt: t0, quoted: true }], awardedInviteId: "i", awardedAt: t0, request: { id: "r", requisitionNumber: "PR-1", stage }, ...x } as never).map(i => `${i.key}:${i.state}`);
  assert.deepEqual(e("before", { onboarding: true }).slice(-3), ["onboard:now", "approval:next", "next:next"]); assert.deepEqual(e("approvers").slice(-2), ["approval:now", "next:next"]); assert.deepEqual(e("approved").slice(-2), ["approval:done", "next:now"]);
  assert.equal(e("over").at(-1), "over:stopped"); assert.equal(e(null).at(-1), "next:now");
  assert.equal(requestStage({ status: "APPROVED", customFieldAnswers: null }), null); assert.equal(requestStage({ status: "REJECTED", customFieldAnswers: done() }), "over");
});
