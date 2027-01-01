import assert from "node:assert/strict";
import { test } from "node:test";
import { changes, describe } from "../lib/activity-words";
import { ruleSchema, stepRows } from "../lib/approval-rule-schema";
import { choicesProblem, questionCreate } from "../lib/question-schema";
import { SCOPES, accessOf } from "../lib/settings-words";
import { ENDPOINTS } from "../lib/api-reference";

const rule = { name: "Large", steps: [{ stepType: "MANAGER" }] };
const says = (x: unknown) => { const r = ruleSchema.safeParse(x); return r.success === false ? r.error.issues[0].message : null; };

test("a rule always says who approves", () => {
  assert.equal(says(rule), null);
  assert.equal(says({ ...rule, steps: [] }), "Add at least one approval step");
  assert.equal(says({ name: "x" }), "Add at least one approval step");
  assert.equal(says({ ...rule, steps: [{ stepType: "EXECUTIVE" }] }), "Choose who approves at each step");
  assert.equal(says({ ...rule, steps: [{ stepType: "CUSTOM" }] }), "Choose the people or groups who approve");
});
test("a rule's amounts make sense, and steps are numbered in order", () => {
  assert.equal(says({ ...rule, minAmount: 10, maxAmount: 5 }), "The lowest amount is above the highest one");
  assert.equal(says({ ...rule, minAmount: 0, maxAmount: 0 }), null);
  assert.equal(says({ ...rule, minAmount: -1 }), "Amounts can't be below zero");
  const r = ruleSchema.parse({ ...rule, category: " ", steps: [{ stepType: "FINANCE" }, { stepType: "CUSTOM", approverUserIds: ["a", "a", "b"], approverMode: "ALL" }] });
  assert.equal(r.category, null);
  assert.deepEqual(stepRows(r.steps).map(s => [s.sequence, s.approverUserIds.length, s.approverMode]), [[1, 0, "ANY"], [2, 2, "ALL"]]);
});
test("access is read from the sign-in, not from the saved status", () => {
  const at = new Date();
  assert.equal(accessOf({ authId: "x", inviteStatus: "PENDING", invitedAt: at }), "active");
  assert.equal(accessOf({ authId: "x", inviteStatus: "INACTIVE", invitedAt: at }), "off");
  assert.equal(accessOf({ authId: "pending_1", inviteStatus: "ACTIVE", invitedAt: at }), "invited");
  assert.equal(accessOf({ authId: null, inviteStatus: "PENDING", invitedAt: null }), "new");
});
test("a choice needs choices", () => {
  assert.equal(choicesProblem("DROPDOWN", ["one"]), "Give at least two answers to choose from");
  assert.equal(choicesProblem("DROPDOWN", ["one", "two"]), null);
  assert.equal(choicesProblem("TEXT", []), null);
  assert.equal(questionCreate.safeParse({ name: "Why?", entity: "PURCHASE_ORDER", fieldType: "TEXT" }).success, false);
});
test("activity reads as sentences and shows what changed", () => {
  const row = (action: string, entity: string, details = {}) => ({ id: "1", event: `${entity}.${action}`, createdAt: "", request: { userName: "Asha", entityLabel: "Ben", action, entity, details } });
  assert.equal(describe(row("UPDATED", "USER", { access: { from: "on", to: "off" } })), 'Asha switched off access for "Ben"');
  assert.equal(describe(row("UPLOADED", "LOOKUP", { created: 2, updated: 1 })), "Asha uploaded 3 list values");
  assert.equal(describe(row("UPLOADED", "USER", { created: 1 })), "Asha uploaded 1 person");
  assert.equal(describe(row("SENT", "USER")), 'Asha invited "Ben"');
  assert.deepEqual(changes(row("UPDATED", "WORKSPACE", { approvalReminderHours: { from: 48, to: 24 } })), ["days before a reminder: 2 to 1"]);
  assert.deepEqual(changes(row("UPDATED", "USER", { role: { from: "APPROVER", to: "ADMIN" }, managerId: { from: "id1", to: "id2" }, department: { from: null, to: "Sales" } })), ["role: Approver to Admin", "manager changed", "department: nothing to Sales"]);
});
test("the API reference only asks for access that can be given", () => {
  for (const e of ENDPOINTS) if (e.scope) assert.ok(e.scope in SCOPES, e.scope);
});
