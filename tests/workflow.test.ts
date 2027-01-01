import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, branchesOf, inTurn } from "@/lib/approval-branches";
import { approvalRows, leftToRequester, statusAt } from "@/lib/approval-matrix";
import { ruleSchema, stepRows } from "@/lib/approval-rule-schema";
import { fileRights } from "@/lib/request-files";
import { stepFor } from "@/lib/requisition-access";
import { headline, journey } from "@/lib/requisition-journey";
import { editSchema } from "@/lib/supplier-change";
import { addSums, supplierSight } from "@/lib/supplier-table";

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
  assert.deepEqual(supplierSight(org, "REQUESTOR"), { spend: false, risks: false });
  assert.deepEqual(supplierSight(org, "APPROVER"), { spend: true, risks: true });
});
test("several reviews at once, or people chosen by name, aren't with any one team", () => {
  const s = (sequence: number, stepType: string, stepLabel: string | null = null) => ({ sequence, stepType, stepLabel }) as never;
  assert.equal(statusAt([s(1, "PROCUREMENT"), s(2, "FINANCE")]), "PROCUREMENT_REVIEW");
  assert.equal(statusAt([s(2, "CUSTOM", "Legal"), s(3, "FINANCE")]), "SUBMITTED");
  assert.equal(statusAt([s(2, "FINANCE"), s(2, "PROCUREMENT")]), "SUBMITTED");
  assert.equal(statusAt([]), "APPROVED");
});
