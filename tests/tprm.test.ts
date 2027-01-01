import { test } from "node:test";
import assert from "node:assert/strict";
import type { Supplier, SupplierOnboardingProfile } from "@prisma/client";
import { describe as say } from "@/lib/activity-words";
import { withNeeded } from "@/lib/license-catalog";
import { menuFor } from "@/lib/nav";
import { computeSupplierRisk, coverage, DOMAIN_WEIGHTS } from "@/lib/supplier-risk";
import { canDecide, ownAnswers } from "@/lib/tprm/assess";
import { complete, exposureOf, FACTORS, LEVELS, reviewMonths, type Profile } from "@/lib/tprm/exposure";
import { CHECKS, notRelevant, QUESTIONS, questionsFor } from "@/lib/tprm/questions";
import { areaResults, carryOver, gapsOf, suggestion, unanswered, type Answers, type Review } from "@/lib/tprm/score";
import { concern, standing } from "@/lib/tprm/standing";

const CLEANER: Profile = { data: "none", access: "site", impact: "little", replace: "easy", customers: "no", others: "no" };
const PAYROLL: Profile = { data: "sensitive", access: "systems", impact: "days", replace: "months", customers: "no", others: "yes" };
/** Every answer the way we'd like it, except those given. */
const all = (p: Profile, but: Answers = {}): Answers => ({ ...Object.fromEntries(questionsFor(p, exposureOf(p).level).map(q => [q.id, { a: q.good === "NO" ? "NO" as const : "YES" as const }])), ...but });
const review = (p: Profile, but: Answers = {}, more: Partial<Review> = {}): Review => ({ profile: p, exposure: exposureOf(p).level, answers: all(p, but), checks: {}, fixed: [], ...more });

test("exposure follows what they do, and one serious thing is enough to matter", () => {
  assert.equal(exposureOf(CLEANER).level, "LOW"); assert.equal(exposureOf(PAYROLL).level, "CRITICAL");
  assert.ok(LEVELS.indexOf(exposureOf({ ...CLEANER, data: "sensitive" }).level) >= 2, "sensitive data alone is high");
  assert.equal(exposureOf(PAYROLL).because[0], "They handle sensitive information"); assert.deepEqual(exposureOf(PAYROLL).because.length, 5);
  assert.ok(!complete({ data: "none" })); assert.ok(complete(CLEANER));
  // A worse answer never lowers it.
  for (const f of FACTORS) { let was = -1; for (const c of [...f.choices].sort((a, b) => a.weight - b.weight)) { const now = exposureOf({ ...CLEANER, [f.key]: c.value }).score; assert.ok(now >= was, `${f.key} ${c.value}`); was = now; } }
  assert.deepEqual(LEVELS.map(l => reviewMonths(l, false)), [36, 24, 12, 6]); assert.equal(reviewMonths("LOW", true), 6);
});
test("suppliers are only asked what fits, and more when they could do real harm", () => {
  const few = questionsFor(CLEANER, "LOW"), many = questionsFor(PAYROLL, "CRITICAL");
  assert.ok(few.length < 20 && many.length === QUESTIONS.length, `${few.length} and ${many.length}`);
  assert.ok(few.every(q => !["Information security & cyber", "Data privacy", "Concentration & fourth-party"].includes(q.area) && !q.deep));
  assert.equal(notRelevant("Financial", CLEANER), null); assert.match(notRelevant("Data privacy", CLEANER)!, /no personal details/);
  assert.equal(new Set(QUESTIONS.map(q => q.id)).size, QUESTIONS.length); assert.ok(QUESTIONS.every(q => q.area in DOMAIN_WEIGHTS) && CHECKS.every(c => c.area in DOMAIN_WEIGHTS));
});
test("answers that fall short become problems, the worst first", () => {
  assert.deepEqual(gapsOf(review(PAYROLL)), []); assert.deepEqual(suggestion(review(PAYROLL)), { decision: "ACCEPTED", why: "Nothing falls short." });
  const g = gapsOf(review(PAYROLL, { "sec-owner": { a: "NO" }, "sec-mfa": { a: "NO", note: "Next year" }, "sec-breach": { a: "YES" }, "sec-patch": { a: "PARTLY" }, "ops-plan": { a: "NA" } }));
  assert.deepEqual(g.map(x => [x.questionId, x.severity, x.partly]), [["sec-mfa", "HIGH", false], ["sec-patch", "MEDIUM", true], ["sec-breach", "MEDIUM", false], ["sec-owner", "LOW", false]]); assert.equal(g[0].note, "Next year"); assert.ok(g[0].fixInDays < g[3].fixInDays);
  assert.equal(suggestion(review(PAYROLL, { "sec-mfa": { a: "NO" } })).decision, "CONDITIONS"); assert.equal(suggestion(review(PAYROLL, { "san-list": { a: "YES" } })).decision, "DECLINED");
  assert.equal(suggestion(review(PAYROLL, Object.fromEntries(["sec-mfa", "sec-encrypt", "prv-purpose", "ops-plan"].map(k => [k, { a: "NO" as const }])))).decision, "DECLINED");
  assert.equal(suggestion(review(CLEANER, {}, { checks: { news: { result: "CONCERN" } } })).decision, "CONDITIONS");
  assert.equal(unanswered(PAYROLL, "CRITICAL", {}).length, QUESTIONS.length); assert.deepEqual(Object.keys(carryOver(CLEANER, "LOW", { "sec-mfa": { a: "YES" }, "fin-solvent": { a: "YES" } })), ["fin-solvent"]);
});
test("an area is as bad as what's missing from it, until that's put right", () => {
  const sec = (r: Review) => areaResults(r).find(a => a.area === "Information security & cyber")!;
  assert.equal(sec(review(PAYROLL)).score, 5); assert.match(sec(review(PAYROLL)).rationale[0], /^All 11 answers/);
  const bad = review(PAYROLL, { "sec-mfa": { a: "NO" } }); assert.equal(sec(bad).score, 60, "something we wouldn't do without"); assert.equal(sec({ ...bad, fixed: ["sec-mfa"] }).score, 5);
});
test("the rating uses the assessment, our checks and open problems, and leaves out what doesn't apply", () => {
  const s = { country: "India", taxId: "T1", bankAccountNumber: "1", businessCritical: false, sanctionsConfirmed: false, createdAt: new Date(2020, 1) } as Supplier, rate = (more: Parameters<typeof computeSupplierRisk>[3]) => computeSupplierRisk(s, null as SupplierOnboardingProfile | null, [], more), area = (b: ReturnType<typeof rate>, d: string) => b.domains.find(x => x.domain === d);
  const before = rate({}), good = rate({ review: review(PAYROLL) }); assert.ok(good.domains.length > before.domains.length); assert.ok(area(good, "Data privacy"));
  const light = rate({ review: review(CLEANER) }); assert.deepEqual(light.notRelevant!.map(x => x.domain).sort(), ["Data privacy", "Information security & cyber"]); assert.ok(!light.unscored.some(u => u.domain === "Data privacy")); assert.match(coverage(light), /^8 of 9/);
  const worse = rate({ review: review(PAYROLL, { "sec-mfa": { a: "NO" }, "prv-agreement": { a: "NO" } }) }); assert.ok(worse.riskScore > good.riskScore);
  assert.equal(area(rate({ review: review(CLEANER, {}, { checks: { news: { result: "CONCERN", note: "A fine in 2025", by: "Asha" } } }) }), "Reputational")!.score, 65);
  const problem = [{ domain: "Data privacy", severity: "HIGH", description: "No agreement" }]; assert.equal(area(rate({ problems: problem }), "Data privacy")!.score, 65); assert.equal(area(rate({ problems: problem, accepted: ["Data privacy"] }), "Data privacy")!.score, 0);
  assert.equal(rate({ problems: [{ domain: "General", severity: "HIGH", description: "x" }] }).riskScore, before.riskScore);
});
test("who may decide, and where an assessment stands", () => {
  assert.ok(ownAnswers({ answeredById: "me", exposure: "HIGH" }, "me")); assert.ok(!ownAnswers({ answeredById: "me", exposure: "MEDIUM" }, "me")); assert.ok(!ownAnswers({ answeredById: null, exposure: "CRITICAL" }, "me"));
  assert.ok(canDecide({ status: "DRAFT", exposure: "LOW" })); assert.ok(!canDecide({ status: "DRAFT", exposure: "MEDIUM" })); assert.ok(!canDecide({ status: "SENT", exposure: "LOW" })); assert.ok(canDecide({ status: "SUBMITTED", exposure: "CRITICAL" }));
  const now = new Date(2027, 0, 10), one = (status: string, x = {}) => ({ status, dueDate: null, createdById: "a", decision: null, decidedAt: null, ...x });
  assert.deepEqual([standing(null, null, now), standing(one("DRAFT"), null, now), standing(one("DRAFT", { createdById: null }), null, now), standing(one("SENT", { dueDate: new Date(2027, 0, 20) }), null, now), standing(one("SENT", { dueDate: new Date(2027, 0, 2) }), null, now), standing(one("SUBMITTED"), null, now), standing(null, one("DECIDED", { decision: "DECLINED" }), now)].map(x => x.key), ["none", "draft", "review", "sent", "late", "answered", "decided"]);
  assert.deepEqual([concern("LOW", "LOW"), concern("CRITICAL", "LOW"), concern("MEDIUM", "MEDIUM"), concern("HIGH", "HIGH"), concern("LOW", "CRITICAL")], ["fine", "fine", "watch", "act", "act"]);
});
test("the module is sold with what it needs, and only shown to the buying team", () => {
  assert.deepEqual(withNeeded(["TPRM"]).sort(), ["SUPPLIER_RISK", "TPRM"]); assert.deepEqual(withNeeded(["SOURCING"]), ["SOURCING"]);
  const sees = (role: "REQUESTOR" | "APPROVER" | "ADMIN", m: ("TPRM" | "SUPPLIER_RISK")[]) => menuFor(role, m).some(a => a.pages.some(p => p.href === "/dashboard/risk"));
  assert.ok(sees("ADMIN", ["TPRM", "SUPPLIER_RISK"])); assert.ok(!sees("APPROVER", ["TPRM", "SUPPLIER_RISK"])); assert.ok(!sees("REQUESTOR", ["TPRM", "SUPPLIER_RISK"])); assert.ok(!sees("ADMIN", ["SUPPLIER_RISK"]));
});
test("each step reads as a sentence in the activity", () => {
  const line = (details: Record<string, unknown>, userName = "Asha") => say({ id: "1", event: "", createdAt: "", request: { userName, entity: "SUPPLIER", entityLabel: "Nova", action: "UPDATED", details: { assessment: true, ...details } } });
  assert.equal(line({ exposure: "HIGH" }), 'Asha set the exposure of "Nova" to high'); assert.equal(line({ sent: "questions" }), 'Asha sent risk questions to "Nova"'); assert.equal(line({ answered: true }, "Nova (supplier)"), 'Nova (supplier) answered the risk questions for "Nova"'); assert.equal(line({ decision: "CONDITIONS", problems: 2 }), 'Asha accepted, with conditions, the risk of "Nova", with 2 problems to fix'); assert.equal(line({ cancelled: true }), 'Asha ended the risk assessment of "Nova"');
});
