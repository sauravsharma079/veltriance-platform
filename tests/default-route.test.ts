import test from "node:test";
import assert from "node:assert/strict";
import { bookedRows, type CodeChart } from "@/lib/account-codes";
import { describe } from "@/lib/activity-words";
import { contractByDefault, defaultRouteWords, defaultSteps, limitsFor, needsReason } from "@/lib/default-route";
import { emptyDraft, nextAsk, applyAnswer, asRequest, reopen, skipAsk, type Draft, type Facts } from "@/lib/intake/draft";
import { mayRelease } from "@/lib/intake/release";
import { missingFrom } from "@/lib/intake-agent";
import { agreedFor, isOver } from "@/lib/order-approval";
import { contractOnlyForServices, FLAGGED, keptOn, needsQuote, PART_QUOTED, partQuoted, SERVICES_ONLY, WAIVED } from "@/lib/part-quotes";
import { contractOpen } from "@/lib/request-contract-choice";
import { headline, journey } from "@/lib/requisition-journey";
import { asDraft, canDrop, canTakeBack } from "@/lib/requisition-withdraw";
import { askedFor, type Here } from "@/lib/step-people";

const kinds = (amount: number, currency: string) => defaultSteps(amount, currency).map(s => s.stepType);
test("with no rule of their own, the manager is always first and the limits suit the currency", () => {
  assert.deepEqual(kinds(60_000, "INR"), ["MANAGER"]); assert.deepEqual(kinds(100_000, "INR"), ["MANAGER", "PROCUREMENT"]); assert.deepEqual(kinds(3_500_000, "INR"), ["MANAGER", "PROCUREMENT", "FINANCE"]);
  assert.deepEqual(kinds(4_999, "USD"), ["MANAGER"]); assert.deepEqual(kinds(5_000, "usd"), ["MANAGER", "PROCUREMENT"]); assert.deepEqual(kinds(25_000, "XYZ"), ["MANAGER", "PROCUREMENT", "FINANCE"]);
  assert.deepEqual(defaultSteps(1e6, "INR").map(s => s.sequence), [1, 2, 3]);
  const { small, large } = limitsFor("INR"); assert.match(defaultRouteWords("INR"), /1,00,000|100,000/); assert.ok(small < large);
  assert.equal(contractByDefault(999_999, "INR"), false); assert.equal(contractByDefault(1_000_000, "INR"), true); assert.equal(needsReason(5_000, "USD"), true); assert.equal(needsReason(5_000, "INR"), false);
});

const here: Here[] = [{ id: "a", name: "Asha", role: "ADMIN" }, { id: "b", name: "Ben", role: "ADMIN" }, { id: "l", name: "Lena", role: "APPROVER" }], asha = { id: "a", name: "Asha" };
test("an open approval names who can decide it today, and why it's them", () => {
  const ask = (stepType: string, x: object = {}, who = here, me = asha) => askedFor({ stepType, ...x }, who, me);
  assert.deepEqual(ask("PROCUREMENT"), { who: "Ben", note: "Nobody in Procurement has signed in yet, so it's with Ben." });
  assert.deepEqual(ask("PROCUREMENT", {}, [...here, { id: "r", name: "Ravi", role: "PROCUREMENT" }]), { who: "Ravi" });
  assert.equal(ask("MANAGER").who, "Lena"); assert.match(ask("MANAGER").note!, /no manager set/);
  assert.deepEqual(ask("MANAGER", { approverId: "l", approver: { name: "Lena" } }), { who: "Lena" });
  const away = ask("MANAGER", { approverId: "z", approver: { name: "Zoe" } }); assert.equal(away.who, "Ben"); assert.match(away.note!, /Zoe can't sign in yet/);
  assert.match(ask("FINANCE", {}, [here[0]]).note!, /no other Admin/);
});

const gs = (supplierId: string | null, lineTotal: number) => ({ supplierId, lineTotal });
const plan = (x: object = {}) => ({ decision: { requireSourcing: true }, quoteAll: false, contractForServices: false, ...x });
test("only what has no supplier or price goes out for quotes", () => {
  assert.equal(needsQuote(gs("s", 5)), false); assert.equal(needsQuote(gs(null, 5)), true); assert.equal(needsQuote(gs("s", 0)), true);
  const mixed = [{ lineTotal: 600, taxAmount: 60, chosen: true }, { lineTotal: 300, taxAmount: 30, chosen: false }];
  assert.deepEqual(keptOn(plan(), mixed), { [PART_QUOTED]: 330 });
  assert.deepEqual(keptOn(plan({ quoteAll: true }), mixed), {}, "a policy that wants quotes wants them for everything"); assert.deepEqual(keptOn(plan(), [mixed[1]]), {}); assert.deepEqual(keptOn(plan({ decision: { requireSourcing: false } }), mixed), {});
  assert.deepEqual(keptOn(plan({ contractForServices: true }), [mixed[1]]), { [SERVICES_ONLY]: true }); assert.ok(contractOnlyForServices({ [SERVICES_ONLY]: true })); assert.equal(partQuoted({}), null); assert.equal(partQuoted({ [PART_QUOTED]: 0 }), 0);
});
test("each order of a part-quoted request is held to its own share", () => {
  const r = { totalAmount: 990, customFieldAnswers: { [PART_QUOTED]: 330 }, currency: "INR", status: "APPROVED" }, o = (totalAmount: number, approvedTotal: number) => ({ totalAmount, approvedTotal, currency: "INR", requisition: r, lineItems: [{ lineTotal: totalAmount }] });
  assert.equal(agreedFor(o(660, 660) as never), 660); assert.equal(isOver(o(500, 330) as never), true, "the quote can't use what was approved for the other items"); assert.equal(isOver(o(330, 330) as never), false);
  assert.equal(mayRelease(o(660, 660)), true); assert.equal(mayRelease({ ...o(900, 330) }), false);
});

const t0 = new Date("2027-01-04T09:00:00Z");
const req = (x: object = {}) => ({ status: "APPROVED", createdAt: t0, submittedAt: t0, requireSourcing: true, sourcingEventId: "e", requestor: { name: "Tomas" }, approvalSteps: [], purchaseOrders: [], lineItems: [{ itemType: "GOODS" }], ...x }) as Parameters<typeof journey>[0];
const links = { orders: true, sourcing: true }, at = (r: Parameters<typeof journey>[0], key: string) => journey(r, links).find(i => i.key === key);
const order = { id: "p1", poNumber: "PO-1", status: "SENT", expectedDelivery: null, supplier: { name: "Dell" }, totalAmount: 660 };
test("the route shows onboarding before anyone is chosen, and both halves of a mixed request", () => {
  assert.equal(at(req(), "onboard-maybe")?.state, "next"); assert.equal(at(req({ award: { supplier: "Nova", onboarding: false } }), "onboard-maybe"), undefined);
  const mixed = req({ customFieldAnswers: { [PART_QUOTED]: 330 }, purchaseOrders: [order] });
  assert.equal(at(mixed, "quotes")?.state, "now"); assert.equal(at(mixed, "order")?.title, "Order for the rest"); assert.equal(at(mixed, "p1")?.state, "done"); assert.match(headline(mixed), /^Partly ordered/);
  const all = req({ status: "PO_CREATED", customFieldAnswers: { [PART_QUOTED]: 330 }, purchaseOrders: [order, { ...order, id: "p2", poNumber: "PO-2" }] }); assert.equal(at(all, "quotes")?.state, "done"); assert.equal(at(all, "order"), undefined);
  assert.deepEqual(journey(req({ status: "DRAFT", submittedAt: null, requireSourcing: false, sourcingEventId: null }), links).map(i => i.lane), ["requester", "reviewers", "purchasing", "supplier"], "a draft doesn't look as if it needs no approval");
  const off = req({ quotes: { status: "CANCELLED", asked: 2, received: 0, due: null } }); assert.match(headline(off), /was cancelled/); assert.match(at(off, "quotes")!.detail!, /was cancelled/); assert.equal(at(off, "onboard-maybe"), undefined);
});

const F: Facts = { categories: ["Consulting"], addresses: [], costCenters: [], questions: [], catalog: {}, suppliers: [] };
const work = (x: Partial<Draft> = {}): Draft => ({ ...emptyDraft("INR"), title: "Consulting", category: "Consulting", lines: [{ description: "Consulting", quantity: 1, unit: null, unitPrice: 3_500_000, service: true, fixed: true, startDate: "2027-02-01", endDate: "2027-04-30" }], supplier: { kind: "find" }, ...x });
test("work that suppliers quote on is described, and a large request says what it's for", () => {
  const scope = nextAsk(work(), F)!; assert.deepEqual([scope.field, scope.skip], ["scope:0", undefined]);
  assert.equal(nextAsk(skipAsk(work(), "scope:0"), F)!.field, "scope:0", "a skip kept from before doesn't count"); assert.match(applyAnswer(work(), "scope:0", "not sure", F)!.notes[0], /can't quote/);
  const chosen = nextAsk(work({ supplier: { kind: "file", id: "s", name: "Nova", pending: false } }), F)!; assert.deepEqual([chosen.field, chosen.skip], ["scope:0", "Skip"]);
  const hourly = work(); hourly.lines[0] = { ...hourly.lines[0], fixed: false, quantity: 10, unit: "hours", unitPrice: 100 }; assert.equal(nextAsk(hourly, F)!.field, "scope:0", "also when it's charged by the hour");
  const said = applyAnswer(work(), "scope:0", "Move the database and train the team", F)!.draft, why = nextAsk(said, F)!; assert.deepEqual([why.field, why.skip], ["reason", undefined]); assert.equal(nextAsk(skipAsk(said, "reason"), F)!.field, "reason");
  assert.equal(nextAsk(applyAnswer(said, "reason", "The old system is being switched off", F)!.draft, F), null);
  const small = { ...said, lines: [{ ...said.lines[0], unitPrice: 9_000 }] }; assert.equal(nextAsk(small, F)!.skip, "Skip"); assert.equal(nextAsk(skipAsk(small, "reason"), F), null);
});
test("the department is asked only when it decides something", () => {
  const d = { ...work(), reason: "Needed" }; d.lines[0] = { ...d.lines[0], scope: "All of it" };
  assert.equal(nextAsk(d, F), null); const f = { ...F, departments: ["Finance", "IT"] }; assert.equal(nextAsk(d, f)!.field, "department");
  const it = applyAnswer(d, "department", "it", f)!.draft; assert.equal(asRequest(it).department, "IT"); assert.equal(nextAsk(it, f), null); assert.equal(nextAsk(reopen(it, "department"), f)!.field, "department"); assert.ok(!("department" in asRequest(d)));
});
test("by email, work nobody is named for has to be described once", () => {
  const x = { title: "x", category: "Consulting", currency: null, supplierName: null, supplierEmail: null, lines: [{ description: "Audit", quantity: 1, unitPrice: 500, service: true, fixed: true, scope: null }], answers: {} } as never;
  assert.match(missingFrom(x, ["Consulting"]).problems[0], /what the work includes/); assert.deepEqual(missingFrom(x, ["Consulting"], [], true).problems, []); assert.deepEqual(missingFrom({ ...(x as object), supplierName: "Nova" } as never, ["Consulting"]).problems, []);
});

const chart: CodeChart = { id: "in", name: "India Operations", code: "IN01", currency: null, parts: [{ position: 1, name: "Cost Center", kind: "centre", needed: true, options: [{ code: "CC-1", label: "Technology" }] }, { position: 2, name: "GL Account", kind: "account", needed: true, options: [{ code: "6100", label: "Consulting" }] }], active: true } as never;
test("where it's booked: the chart first, then each part of the code", () => {
  const l = { glCoaId: "in", glCoding: { "1": "CC-1", "2": "6100" } };
  assert.deepEqual(bookedRows([chart], [l, l]), { rows: [["Chart of accounts", "India Operations"], ["Cost Center", "Technology (CC-1)"], ["GL Account", "Consulting (6100)"]], centre: true });
  assert.equal(bookedRows([chart], [l, { glCoaId: "in", glCoding: { "1": "CC-1", "2": "6200" } }]).rows[0][1], "Different for each item"); assert.deepEqual(bookedRows([chart], [{}]), { rows: [], centre: false });
});
test("changing the cost centre of a code settles it again", () => {
  const f = { ...F, charts: [chart], costCenters: ["Technology"] }, d = { ...work(), chart: "in", costCenter: "Technology", codes: { "2": "6100" } }, again = applyAnswer(reopen(d, "code:1"), "code:1", "CC-1", f)!.draft;
  assert.equal(nextAsk({ ...again, lines: [{ ...again.lines[0], scope: "All" }], reason: "x" }, f), null);
});

test("taking a request back: who may, until when, and what's left of it", () => {
  const r = (status: string, x: object = {}) => ({ status, requestorId: "t", customFieldAnswers: null, ...x }), me = (id: string, role = "REQUESTOR") => ({ id, role });
  assert.ok(canTakeBack(r("PROCUREMENT_REVIEW"), me("t"))); assert.ok(canTakeBack(r("MANAGER_APPROVAL"), me("a", "ADMIN"))); assert.ok(!canTakeBack(r("MANAGER_APPROVAL"), me("p", "PROCUREMENT"))); assert.ok(!canTakeBack(r("APPROVED"), me("t"))); assert.ok(!canTakeBack(r("MANAGER_APPROVAL", { customFieldAnswers: { _directOrder: true } }), me("t")));
  assert.ok(canDrop(r("DRAFT"), me("t"))); assert.ok(!canDrop(r("DRAFT"), me("p", "PROCUREMENT"))); assert.ok(!canDrop(r("MANAGER_APPROVAL"), me("t")));
  const back = asDraft({ customFieldAnswers: { os: "Mac", [PART_QUOTED]: 3, [SERVICES_ONLY]: true, [FLAGGED]: { own: false, said: null } }, policyException: true, policyExceptionNote: "Over budget.", lineItems: [{ supplierId: null }, { supplierId: "s" }] });
  assert.deepEqual(back, { customFieldAnswers: { os: "Mac", _findSupplier: true }, policyException: false, policyExceptionNote: null });
  assert.deepEqual(asDraft({ customFieldAnswers: null, policyException: true, policyExceptionNote: "Ours", lineItems: [{ supplierId: "s" }] }), { customFieldAnswers: {} }, "what they said themselves stays");
});
test("a contract can be asked for or let go while something is still to be ordered", () => {
  const r = (status: string, purchaseOrders: { status: string }[] = [], customFieldAnswers: unknown = null) => ({ status, purchaseOrders, customFieldAnswers });
  assert.ok(contractOpen(r("MANAGER_APPROVAL"))); assert.ok(contractOpen(r("APPROVED"))); assert.ok(contractOpen(r("PO_CREATED", [{ status: "DRAFT" }]))); assert.ok(!contractOpen(r("PO_CREATED", [{ status: "SENT" }]))); assert.ok(!contractOpen(r("DRAFT"))); assert.ok(!contractOpen(r("APPROVED", [], { _directOrder: true })));
  const log = (details: object) => describe({ id: "1", event: "REQUISITION.UPDATED", createdAt: t0, request: { userName: "Asha", entity: "REQUISITION", entityLabel: "REQ-1", action: "UPDATED", details: details as never } });
  assert.equal(log({ takenBack: true }), 'Asha took back "REQ-1" before it was decided'); assert.equal(log({ contractNeeded: false, reason: "Covered" }), 'Asha let "REQ-1" go ahead without a contract: "Covered"'); assert.equal(log({ contractNeeded: true }), 'Asha asked for a signed contract on "REQ-1"'); assert.ok(WAIVED.startsWith("_"));
});
