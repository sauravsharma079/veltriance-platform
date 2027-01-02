import assert from "node:assert/strict";
import { test } from "node:test";
import { refsOf, ruleSchema } from "../lib/approval-rule-schema";
import { readReviewers, reviewsFor, tidy } from "../lib/code-reviewers";
import { groupSchema } from "../lib/group-schema";
import { applies, codeName, codeValue, holds, inWords, noFacts, readConditions, type Condition, type Facts } from "../lib/rule-conditions";

const facts = (x: Partial<Facts>): Facts => ({ ...noFacts(), ...x }), is = (field: Condition["field"], ...values: string[]): Condition => ({ field, not: false, values }), isNot = (field: Condition["field"], ...values: string[]): Condition => ({ field, not: true, values });
const says = (x: unknown) => { const r = ruleSchema.safeParse(x); return r.success === false ? r.error.issues[0].message : null; };

test("every condition has to hold, and any one of its values is enough", () => {
  const f = facts({ supplier: ["dell", "hp"], chart: ["in"], category: ["IT Hardware"] });
  assert.ok(holds([], f)); assert.ok(holds([is("supplier", "hp", "apple"), is("chart", "in")], f)); assert.ok(!holds([is("supplier", "hp"), is("chart", "uk")], f));
  assert.ok(holds([is("category", "it hardware")], f), "letters' case doesn't matter");
  assert.ok(!holds([isNot("supplier", "dell")], f), "is not means it isn't there at all"); assert.ok(holds([isNot("supplier", "apple")], f)); assert.ok(holds([isNot("costCenter", "CC-1")], f));
  assert.ok(!holds([is("costCenter", "CC-1")], f), "what isn't known doesn't match");
});
test("an account code is only the same one in its own chart and place", () => {
  const f = facts({ code: [codeValue("in", 2, "5100")] });
  assert.ok(holds([is("code", codeValue("in", "2", "5100"))], f)); assert.ok(!holds([is("code", codeValue("uk", 2, "5100"))], f)); assert.ok(!holds([is("code", codeValue("in", 1, "5100"))], f));
});
test("a rule written before there were conditions still applies as it did", () => {
  const old = { minAmount: 1000, maxAmount: null, category: "IT Hardware", department: null, conditions: null };
  assert.ok(applies(old, 1000, facts({ category: ["IT Hardware"] }))); assert.ok(!applies(old, 999, facts({ category: ["IT Hardware"] }))); assert.ok(!applies(old, 5000, facts({ category: ["Travel"] })));
});
test("conditions that can't be read never widen a rule", () => {
  assert.equal(readConditions([{ field: "colour", values: ["red"] }]), null); assert.equal(readConditions([{ field: "supplier", values: [] }]), null); assert.deepEqual(readConditions(null), []);
  assert.ok(!applies({ minAmount: null, maxAmount: null, category: null, department: null, conditions: "oops" }, 5, noFacts()));
});
test("conditions read back as a sentence", () => {
  const name = (_: string, v: string) => v.toUpperCase();
  assert.equal(inWords(is("supplier", "a"), name), "Supplier is A"); assert.equal(inWords(is("supplier", "a", "b", "c"), name), "Supplier is A, B or C"); assert.equal(inWords(isNot("category", "a", "b", "c", "d", "e"), name), "Category is not A, B, C or 2 more");
});
test("each kind of rule keeps only what it uses, and says what's missing", () => {
  const block = { kind: "BLOCK", name: "Closed", message: "Ask Finance", conditions: [is("costCenter", "CC-1")] };
  assert.equal(says(block), null); assert.equal(says({ ...block, message: " " }), "Write what the requester reads"); assert.equal(says({ ...block, conditions: [] }), "Say when this applies. Without that, nobody could submit anything");
  assert.equal(says({ ...block, conditions: [], minAmount: 5 }), null); assert.equal(says({ ...block, conditions: [{ field: "supplier", values: [] }] }), "Choose at least one value for each condition, or remove it");
  assert.equal(says({ kind: "WARN", name: "Hm", message: "Check" }), null); assert.equal(says({ kind: "WATCH", name: "Tell" }), "Choose who is kept informed"); assert.equal(says({ kind: "WATCH", name: "Tell", watcherGroupIds: ["g"] }), null);
  const r = ruleSchema.parse({ ...block, steps: [{ stepType: "MANAGER" }], watcherUserIds: ["u"] }); assert.deepEqual([r.steps.length, r.watcherUserIds.length, r.message], [0, 0, "Ask Finance"]);
  assert.equal(says({ name: "Legal", steps: [{ stepType: "CUSTOM", approverGroupIds: ["g"] }] }), null, "a group on its own is enough");
});
test("everyone and everything a rule names is checked", () => {
  const r = ruleSchema.parse({ name: "x", conditions: [is("supplier", "s1"), is("chart", "c1"), is("code", codeValue("c2", 1, "5100")), is("requester", "u3")], steps: [{ stepType: "CUSTOM", approverUserIds: ["u1"], approverGroupIds: ["g1"] }] });
  assert.deepEqual(refsOf(r), { users: ["u1", "u3"], groups: ["g1"], suppliers: ["s1"], charts: ["c1", "c2"] });
});
test("codes with the same reviewers share one review, and different ones each get theirs", () => {
  const fin = { users: ["a"], groups: [] }, legal = { users: [], groups: ["g"] };
  const r = reviewsFor([{ name: "IT", reviewers: { finance: fin } }, { name: "Hardware", reviewers: { finance: { users: ["a"], groups: [] }, legal } }, { name: "Travel", reviewers: { finance: { users: ["b"], groups: [] } } }, { name: "None", reviewers: null }]);
  assert.deepEqual(r.map(x => [x.key, x.codes]), [["finance", ["IT", "Hardware"]], ["legal", ["Hardware"]], ["finance", ["Travel"]]]);
  assert.equal(tidy({ finance: { users: [], groups: [] } }), null); assert.equal(readReviewers("nonsense"), null);
});
test("a group has a name and somebody in it", () => {
  const no = (x: unknown) => { const r = groupSchema.safeParse(x); return r.success === false ? r.error.issues[0].message : null; };
  assert.equal(no({ name: "Legal", userIds: ["a", "a"] }), null); assert.equal(no({ name: "", userIds: ["a"] }), "Give the group a name"); assert.equal(no({ name: "Legal", userIds: [] }), "Add at least one person");
});

test("a chart's cost centre and account are looked at together, on the same item", () => {
  const cc = (x: string) => codeValue("in", 1, x), gl = (x: string) => codeValue("in", 2, x), rule = (codes: string[], not = false): Condition => ({ field: "chart", not, values: ["in"], codes });
  const f = facts({ chart: ["in"], booked: [{ chart: "in", codes: [cc("CC-1"), gl("5100")] }, { chart: "in", codes: [cc("CC-2"), gl("6100")] }] });
  assert.ok(holds([rule([cc("CC-1"), gl("5100")])], f)); assert.ok(!holds([rule([cc("CC-1"), gl("6100")])], f), "the two are on different items"); assert.ok(holds([rule([cc("CC-1"), cc("CC-2"), gl("6100")])], f), "any one of a part's codes is enough");
  assert.ok(holds([rule([gl("5100")])], f), "a part left alone means any"); assert.ok(holds([rule([cc("CC-9")], true)], f)); assert.ok(!holds([rule([cc("CC-1"), gl("5100")], true)], f)); assert.ok(!holds([rule([cc("CC-1")])], facts({ chart: ["in"] })), "not coded yet doesn't match");
});
test("codes stay with their chart, and only a chart has them", () => {
  const read = (x: object) => readConditions([x])![0];
  assert.deepEqual(read({ field: "chart", values: ["in"], codes: ["in|1|A", "uk|1|B"] }), { field: "chart", not: false, values: ["in"], codes: ["in|1|A"] });
  assert.deepEqual(read({ field: "category", values: ["IT"], codes: ["in|1|A"] }), { field: "category", not: false, values: ["IT"] });
  const charts = [{ id: "in", name: "India", parts: [{ position: 1, name: "Cost centre", options: [{ code: "CC-1", label: "IT" }, { code: "CC-2", label: "Sales" }] }, { position: 2, name: "GL account", options: [{ code: "5100", label: "Hardware" }] }] }];
  const words = inWords({ field: "chart", not: false, values: ["in"], codes: ["in|1|CC-1", "in|1|CC-2", "in|2|5100"] }, (f, v) => (f === "part" || f === "partCode" ? codeName(charts, v, f) : "India"));
  assert.equal(words, "Chart of accounts is India with Cost centre CC-1 IT or CC-2 Sales and GL account 5100 Hardware");
});
