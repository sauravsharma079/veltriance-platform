import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, branchesOf, inTurn } from "@/lib/approval-branches";
import { approvalRows, leftToRequester, statusAt } from "@/lib/approval-matrix";
import { ruleSchema, stepRows } from "@/lib/approval-rule-schema";
import { fileRights } from "@/lib/request-files";
import { stepFor } from "@/lib/requisition-access";
import { headline, journey } from "@/lib/requisition-journey";
import { editSchema } from "@/lib/supplier-change";
import { spell, timing, usualTimes } from "@/lib/step-times";
import { nextFor } from "@/lib/supplier-next";
import { addSums, shareOf, supplierSight } from "@/lib/supplier-table";

const rule = (steps: object[]) => ruleSchema.safeParse({ name: "Large", steps });
const two = [{ stepType: "PROCUREMENT" }, { stepType: "CUSTOM", stepLabel: "Legal review", approverUserIds: ["lee"] }, { stepType: "CUSTOM", stepLabel: "Security review", approverUserIds: ["sam", "sol"], beside: true }, { stepType: "FINANCE" }];

test("a rule keeps side-by-side steps at one position, and refuses two nobody could tell apart", () => {
  const r = rule(two); assert.ok(r.success);
  assert.deepEqual(stepRows(r.data!.steps).map(s => s.sequence), [1, 2, 2, 3]);
  assert.ok(!("beside" in stepRows(r.data!.steps)[0]), "only what the table holds");
  const same = rule([{ stepType: "FINANCE" }, { stepType: "FINANCE", beside: true }]);
  assert.ok(!same.success); assert.match(same.error!.issues[0].message, /different names/);
  assert.deepEqual(stepRows(rule([{ stepType: "FINANCE", beside: true }]).data!.steps).map(s => s.sequence), [1], "the first has nothing to run beside");
});

test("positions survive into the request, and indistinguishable steps wait their turn", () => {
  const defs = stepRows(rule(two).data!.steps).map(s => ({ ...s, assignedUserId: null })) as never[];
  assert.deepEqual(approvalRows(defs, null, "me").map(r => [r.sequence, r.stepLabel, r.approverId]), [[1, null, null], [2, "Legal review", "lee"], [2, "Security review", "sam"], [2, "Security review", "sol"], [3, null, null]]);
  const s = (sequence: number, stepLabel: string | null) => ({ sequence, stepType: "CUSTOM", stepLabel });
  assert.deepEqual(arrange([s(1, null), s(1, null), s(4, "A"), s(4, "B")]).map(x => x.sequence), [1, 2, 3, 3]);
  assert.deepEqual(inTurn([s(2, "B"), s(1, "A"), s(2, "C")]).map(g => g.map(x => x.stepLabel)), [["A"], ["B", "C"]]);
  assert.equal(branchesOf([s(1, "Legal"), s(1, "legal "), s(1, "IT")]).length, 2);
});

const step = (sequence: number, stepLabel: string, approver: string | null, status = "PENDING", x: object = {}) => ({ id: `${sequence}-${stepLabel}-${approver}`, sequence, stepType: "CUSTOM" as const, stepLabel, approverId: approver, approver: approver ? { name: approver } : null, status, approverMode: "ANY", comment: null, decidedAt: null, ...x });
test("whose review it is: their own, then one they cover, then an admin stepping in", () => {
  const open = [step(2, "Legal", "lee"), step(2, "Security", "sam")];
  assert.equal(stepFor(open, { id: "sam", role: "ADMIN" }, "me", [])!.stepLabel, "Security");
  assert.equal(stepFor(open, { id: "boss", role: "ADMIN" }, "me", ["sam"])!.stepLabel, "Security");
  assert.equal(stepFor(open, { id: "boss", role: "ADMIN" }, "me", [])!.stepLabel, "Legal");
  assert.equal(stepFor(open, { id: "me", role: "ADMIN" }, "me", []), undefined, "never their own request");
});
test("a sole admin is left only the reviews nobody else can answer", () => {
  const open = [step(1, "Legal", "lee"), step(1, "Security", "gone")];
  assert.deepEqual(leftToRequester(open, [{ id: "lee", role: "REQUESTOR" }], "me").map(s => s.stepLabel), ["Security"]);
});

const req = (x: object) => ({ status: "PROCUREMENT_REVIEW", createdAt: new Date(), submittedAt: new Date(), requireSourcing: false, sourcingEventId: null, requestor: { name: "Tomas" }, approvalSteps: [], purchaseOrders: [], ...x }) as never;
const links = { orders: true, sourcing: true };
test("the workflow stacks what runs side by side, and each review has its own state", () => {
  const j = journey(req({ approvalSteps: [step(1, "Budget", "Asha", "APPROVED"), step(2, "Legal", "Lee", "APPROVED"), step(2, "Security", "Sam"), step(2, "Security", "Sol"), step(3, "Finance", null)] }), links);
  assert.deepEqual(j.map(i => [i.title, i.state, i.stage]), [["Submitted", "done", undefined], ["Budget", "done", "s1"], ["Legal", "done", "s2"], ["Security", "now", "s2"], ["Finance", "next", "s3"], ["Order", "next", undefined], ["Delivery", "next", undefined]]);
  assert.equal(new Set(j.map(i => i.key)).size, j.length, "every step has its own key");
  assert.deepEqual(j[3].holder, { kind: "person", name: "Sam or Sol" });
});
test("two open reviews are both waited for, and a refusal ends the line there", () => {
  const open = [step(1, "Legal", "Lee"), step(1, "Security", "Sam"), step(1, "Security", "Sol")];
  assert.equal(headline(req({ approvalSteps: open })), "Waiting for Lee, and Sam or Sol to approve");
  const j = journey(req({ status: "REJECTED", approvalSteps: [step(1, "Legal", "Lee", "REJECTED", { comment: "No" }), step(1, "Security", "Sam", "APPROVED"), step(2, "Finance", null, "SKIPPED")] }), links);
  assert.deepEqual(j.map(i => [i.title, i.state]), [["Submitted", "done"], ["Legal", "stopped"], ["Security", "done"]]);
});
test("quotes say how many are in, and who it's with", () => {
  const at = (quotes: object) => journey(req({ status: "APPROVED", requireSourcing: true, sourcingEventId: "e", quotes }), links).find(i => i.key === "quotes")!;
  assert.match(at({ status: "OPEN", asked: 4, received: 2, due: null }).detail!, /^2 of 4 suppliers have quoted$/);
  assert.match(at({ status: "EVALUATION", asked: 1, received: 1, due: null }).detail!, /1 of 1 supplier has quoted. Procurement is choosing/);
  assert.match(at({ status: "DRAFT", asked: 0, received: 0, due: null }).detail!, /choosing who to ask/);
});

test("files: whoever works on a request adds them, and they stay once it's submitted", () => {
  const r = (status: string) => ({ requestorId: "me", status }), me = { id: "me", role: "REQUESTOR" }, boss = { id: "b", role: "APPROVER" }, buyer = { id: "p", role: "PROCUREMENT" };
  assert.deepEqual(fileRights(r("DRAFT"), me), { mayAdd: true, mayRemove: true });
  assert.deepEqual(fileRights(r("MANAGER_APPROVAL"), buyer), { mayAdd: true, mayRemove: false });
  assert.deepEqual(fileRights(r("MANAGER_APPROVAL"), boss), { mayAdd: false, mayRemove: false });
  assert.equal(fileRights(r("REJECTED"), me).mayAdd, false);
});

test("supplier tags come from a list or a spreadsheet cell, once each", () => {
  assert.deepEqual(editSchema.parse({ tags: " Strategic, strategic ;  On  site," }).tags, ["Strategic", "On site"]);
  assert.deepEqual(editSchema.parse({ tags: [] }).tags, []);
  assert.equal(editSchema.safeParse({ tags: ["x".repeat(31)] }).success, false);
  assert.equal(editSchema.parse({ name: "A" }).tags, undefined, "leaving them out changes nothing");
});
test("spend: currencies stay apart, and requesters don't see totals or risks", () => {
  assert.deepEqual(addSums([{ currency: "INR", amount: 5 }, { currency: "USD", amount: 9 }, { currency: "INR", amount: 6 }]), [{ currency: "INR", amount: 11 }, { currency: "USD", amount: 9 }]);
  const org = { licensedModules: ["INTAKE_TO_PO", "SUPPLIER_RISK"], licenseExpiresAt: null } as never;
  assert.deepEqual(supplierSight(org, "REQUESTOR"), { spend: false, risks: false, contracts: false, onboarding: true, next: false });
  assert.deepEqual(supplierSight(org, "APPROVER"), { spend: true, risks: true, contracts: false, onboarding: true, next: true });
});
test("several reviews at once, or people chosen by name, aren't with any one team", () => {
  const s = (sequence: number, stepType: string, stepLabel: string | null = null) => ({ sequence, stepType, stepLabel }) as never;
  assert.equal(statusAt([s(1, "PROCUREMENT"), s(2, "FINANCE")]), "PROCUREMENT_REVIEW");
  assert.equal(statusAt([s(2, "CUSTOM", "Legal"), s(3, "FINANCE")]), "SUBMITTED");
  assert.equal(statusAt([s(2, "FINANCE"), s(2, "PROCUREMENT")]), "SUBMITTED");
  assert.equal(statusAt([]), "APPROVED");
});

const H = 3_600_000, D = 24 * H, t0 = new Date("2026-12-01T09:00:00Z"), after = (ms: number) => new Date(t0.getTime() + ms);
const past = (legal: number, finance: number) => ({ submittedAt: t0, approvalSteps: [{ sequence: 1, stepType: "CUSTOM", stepLabel: "Legal review", status: "APPROVED", decidedAt: after(legal) }, { sequence: 2, stepType: "FINANCE", stepLabel: null, status: "APPROVED", decidedAt: after(legal + finance) }] });
test("usual times are the middle of at least three, counted from when a step opened", () => {
  const u = usualTimes([past(D, 2 * H), past(2 * D, 4 * H), past(40 * D, 6 * H)]);
  assert.equal(u.get("CUSTOM|legal review"), 2 * D, "one forgotten request doesn't skew it"); assert.equal(u.get("FINANCE|"), 4 * H);
  assert.equal(usualTimes([past(D, H), past(D, H)]).size, 0, "two aren't enough to go by");
  assert.equal(spell(20 * 60_000), "under an hour"); assert.equal(spell(D), "1 day"); assert.equal(spell(2.6 * D), "3 days");
});
test("a forecast is made only when every step left has a history and none is late", () => {
  const u = new Map([["CUSTOM|legal review", 2 * D], ["FINANCE|", 4 * H]]), at = (spent: number, extra: object[] = []) => timing(journey(req({ submittedAt: t0, approvalSteps: [step(1, "Legal review", "Lee"), { ...step(2, "", null), stepType: "FINANCE", stepLabel: null }, ...extra] }), links), u, after(spent));
  const ok = at(D); assert.equal(ok.likely!.getTime(), after(D + D + 4 * H).getTime()); assert.equal(ok.notes.s1.text, "1 day so far, usually 2 days"); assert.equal(ok.notes.s2.text, "usually 4 hours");
  const late = at(5 * D); assert.equal(late.likely, null); assert.equal(late.notes.s1.slow, true);
  assert.equal(at(D, [step(3, "IT review", "Sam")]).likely, null, "nothing is known about IT review");
});
test("each step sits with whoever has to act on it", () => {
  const j = journey(req({ requireSourcing: true, approvalSteps: [step(1, "Legal", "Lee")] }), links);
  assert.deepEqual(j.map(i => i.lane), ["requester", "reviewers", "supplier", "supplier", "purchasing", "supplier"], "quotes and the possible onboarding, then the order and delivery");
  const lane = (s: object) => journey(req({ suppliers: [{ id: "x", name: "Nova", status: "PENDING_APPROVAL", portalInvitedAt: t0, portalSubmittedAt: null, ...s }] }), links).find(i => i.key === "onboard-x")!.lane;
  assert.equal(lane({}), "supplier"); assert.equal(lane({ portalSubmittedAt: t0 }), "purchasing", "once they've answered it's Procurement's");
});

const sup = (x: object = {}) => ({ status: "ACTIVE", portalInvitedAt: null, portalSubmittedAt: null, nextReassessmentDue: null, findings: [], documents: [], contracts: [], ...x });
test("what's next with a supplier: the most pressing first, and nothing invented", () => {
  const says = (x: object, onboarding = true) => nextFor(sup(x), onboarding, t0).map(n => [n.text, n.act]);
  assert.deepEqual(says({}), [["Nothing to do", false]]);
  assert.deepEqual(says({ status: "PENDING_APPROVAL" }), [["Send them the onboarding link", true]]); assert.deepEqual(says({ status: "PENDING_APPROVAL", portalInvitedAt: t0 }), [["Waiting for their details", false]]);
  assert.deepEqual(says({ status: "PENDING_APPROVAL", portalSubmittedAt: t0 }), [["Ready for a decision", true]]); assert.deepEqual(says({ status: "PENDING_APPROVAL" }, false), [["Ready for a decision", true]]);
  assert.deepEqual(says({ status: "BLOCKED", findings: [{ dueDate: null }] }).map(x => x[1]), [false]);
  const all = says({ findings: [{ dueDate: after(-D) }, { dueDate: null }], documents: [{ label: "Insurance certificate", expires: after(10 * D) }, { label: "Tax form", expires: after(90 * D) }], contracts: [{ endDate: after(20 * D), autoRenew: false }] }).map(x => x[0] as string);
  assert.match(all[0], /^1 problem past the date/); assert.equal(all.length, 4); assert.ok(!all.some(x => x.includes("Tax form")));
});
test("where the money goes: small ones are counted together, other currencies left out", () => {
  const spend = new Map([["a", [{ currency: "INR", amount: 900 }]], ["b", [{ currency: "INR", amount: 50 }, { currency: "USD", amount: 7 }]], ["c", [{ currency: "INR", amount: 50 }]]]), s = shareOf(spend, new Map([["a", "A"], ["b", "B"], ["c", "C"]]), "INR")!;
  assert.deepEqual([s.total, s.suppliers, s.others, s.parts.map(p => [p.name, p.amount])], [1000, 3, true, [["A", 900], ["2 others", 100]]]);
  assert.equal(shareOf(new Map(), new Map(), "INR"), null);
});
