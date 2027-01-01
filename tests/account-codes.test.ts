import test from "node:test";
import assert from "node:assert/strict";
import { centreOf, codeProblem, findCode, fromText, likelyCodes, mustCode, oneCode, readCode, suggested, withCodes, workOut, type CodeChart, type CodePart } from "@/lib/account-codes";
import { applyAnswer, asRequest, emptyDraft, nextAsk, reopen, saysCode, skipAsk, type Draft, type Facts } from "@/lib/intake/draft";

const centres = [{ code: "CC-1000", label: "CC-1000 — Finance" }, { code: "CC-3000", label: "CC-3000 — IT Infrastructure" }];
const accounts = [{ code: "5100", label: "5100 — IT Hardware Expense" }, { code: "5200", label: "5200 — Software Subscriptions" }, { code: "6100", label: "6100 — Office Supplies" }];
const part = (position: number, name: string, kind: CodePart["kind"], options: CodePart["options"], required = true): CodePart => ({ position, name, kind, needed: required && options.length > 0, options });
// Like the live one: a third part that has to be filled in but has no codes.
const india: CodeChart = { id: "in", name: "India Operations", code: "IN01", currency: "INR", active: true, parts: [part(1, "Cost Center", "centre", centres), part(2, "GL Account", "account", accounts), part(3, "Project Code", "other", [])] };
const uk: CodeChart = { ...india, id: "uk", name: "UK", code: "UK01", currency: "GBP" };

test("a code fills itself in from the cost centre and category, and a part with no codes never holds anyone up", () => {
  const w = workOut([india], { costCentre: "CC-3000 — IT Infrastructure", category: "IT Hardware" });
  assert.deepEqual([w.codes, w.open.length, codeProblem([india], w)], [{ "1": "CC-3000", "2": "5100" }, 0, null]);
  assert.deepEqual(workOut([india], { costCentre: "CC-4410", category: "Catering" }).open.map(p => p.name), ["Cost Center", "GL Account"]);
  assert.equal(workOut([india], { category: "Catering", usual: { chartId: "in", codes: { "1": "CC-1000", "2": "6100" } } }).codes["2"], "6100");
  assert.equal(workOut([india], { category: "Catering", usual: { chartId: "in", codes: { "1": "CC-1000", "2": "6100" } } }).codes["1"], undefined, "someone else's cost centre isn't borrowed");
});
test("what a person chose wins, including leaving a part empty, and a code that's gone is refused", () => {
  assert.equal(workOut([india], { category: "IT Hardware", codes: { "2": "5200" } }).codes["2"], "5200");
  assert.equal(workOut([india], { category: "IT Hardware", codes: { "2": "" } }).codes["2"], undefined);
  assert.match(codeProblem([india], workOut([india], { costCentre: "CC-1000", codes: { "2": "9999" } }))!, /9999 isn't one of the GL Account codes/);
  assert.equal(workOut([india], { chartId: "gone", codes: { "2": "9999" }, category: "IT Hardware" }).wrong, null, "a chart that's gone takes its codes with it");
});
test("with several charts, the currency decides, or it's asked", () => {
  assert.equal(workOut([india, uk], { currency: "GBP" }).chart?.id, "uk"); assert.equal(workOut([india, uk], { currency: "USD" }).chart, null);
  assert.match(codeProblem([india, uk], workOut([india, uk], { currency: "USD" }))!, /which chart/); assert.ok(!mustCode([{ ...india, parts: [india.parts[2]] }]));
});
test("codes are found by code, name or part of a name, and read back in words", () => {
  assert.equal(findCode(accounts, "5200").hit?.code, "5200"); assert.equal(findCode(accounts, "software").hit?.code, "5200"); assert.equal(findCode(accounts, "s").hit, null); assert.equal(findCode(accounts, "e").close.length, 0);
  assert.equal(likelyCodes(accounts, "office chairs", 1)[0].code, "6100");
  assert.deepEqual(readCode([india], { glCoaId: "in", glCoding: { "2": "5100", "1": "CC-3000" } }), { words: "IT Infrastructure, IT Hardware Expense", codes: "CC-3000 - 5100", chart: "India Operations" });
  assert.deepEqual(fromText(india, "CC-3000 - 5100"), { "1": "CC-3000", "2": "5100" }); assert.equal(fromText(india, "CC-3000 - what"), null);
  assert.equal(readCode([india], withCodes([india], { glAccount: "5100" }, "in")!)?.words, "IT Hardware Expense"); assert.equal(readCode([india], { glAccount: "Travel" })?.words, "Travel"); assert.equal(readCode([india], {}), null);
  const a = readCode([india], { glCoaId: "in", glCoding: { "2": "5100" } }); assert.equal(oneCode([a, a])?.codes, "5100"); assert.equal(oneCode([a, null]), null); assert.equal(oneCode([]) ?? null, null);
});

const F: Facts = { categories: ["IT Hardware", "Catering"], addresses: [], costCenters: centres.map(c => c.label), questions: [], catalog: {}, suppliers: [], charts: [india] };
const full = (x: Partial<Draft> = {}): Draft => ({ ...emptyDraft("INR", "CC-3000 — IT Infrastructure"), title: "Laptops", category: "IT Hardware", lines: [{ description: "Laptop", quantity: 1, unit: null, unitPrice: 60000, service: false, fixed: false }], supplier: { kind: "file", id: "s1", name: "Dell", pending: false }, deliveryLocation: "Pune", requiredDate: "2027-03-15", reason: "New team", ...x });
/** With the chart already chosen. */
const inIndia = (x: Partial<Draft> = {}) => full({ chart: "in", ...x });
test("the assistant asks for the chart of accounts first, then a code for each part, and never chooses for anyone", () => {
  const first = nextAsk(full(), F)!; assert.deepEqual([first.field, first.options.map(o => o.value), first.skip], ["chart", ["in"], undefined], "asked even when there's only one");
  const chosen = applyAnswer(full(), "chart", "in", F)!.draft, next = nextAsk(chosen, F)!;
  assert.deepEqual([next.field, next.options[0].value], ["code:2", "5100"], "the cost centre they named is carried over, and the usual account is only listed first");
  assert.equal(nextAsk(applyAnswer(full({ costCenter: null }), "chart", "in", F)!.draft, F)!.field, "code:1");
  const d = inIndia({ category: "Catering" }), ask = nextAsk(d, F)!;
  assert.deepEqual([ask.field, ask.skip, ask.options.length], ["code:2", undefined, 3]);
  assert.equal(applyAnswer(d, "code:2", "I don't know", F)!.notes.length, 1, "it has to be filled in");
  const done = applyAnswer(d, "code:2", "office", F)!.draft;
  assert.equal(nextAsk(done, F), null); assert.deepEqual(asRequest(done).glCoding, { "2": "6100" });
  assert.equal(nextAsk(inIndia({ costCenter: "CC-4410" }), F)!.text, "Which cost centre pays for it?");
  assert.equal(applyAnswer(inIndia({ costCenter: "CC-4410" }), "code:1", "CC-1000", F)!.draft.costCenter, "CC-1000 — Finance", "the request's own cost centre is put right");
  assert.equal(nextAsk(full(), { ...F, charts: [] }), null); assert.equal(nextAsk(full({ costCenter: null }), { ...F, charts: [] })!.field, "costCenter", "without a chart, who pays is still asked");
});
test("a code can be changed, by the button or in words, and an optional part can be left out", () => {
  const booked = inIndia({ codes: { "2": "5100" } });
  assert.equal(nextAsk(booked, F), null); assert.equal(nextAsk(reopen(booked, "code:2"), F)!.field, "code:2");
  assert.deepEqual(saysCode(full(), "book it to account 5200 please", F)!.codes, { "2": "5200" }); assert.equal(saysCode(full(), "make them 5200 each", F), null, "that's a price");
  const loose: Facts = { ...F, charts: [{ ...india, parts: [india.parts[0], { ...india.parts[1], needed: false }] }] }, open = reopen(booked, "code:2");
  assert.equal(nextAsk(open, loose)!.skip, "Leave it out"); assert.equal(nextAsk(skipAsk(open, "code:2"), loose), null);
  assert.equal(nextAsk(reopen(booked, "chart"), { ...F, charts: [india, uk] })!.field, "chart"); assert.equal(applyAnswer(full(), "chart", "uk", { ...F, charts: [india, uk] })!.draft.chart, "uk");
});
test("on the form nothing is filled in until it's chosen", () => {
  const w = workOut([india], { ask: true, category: "IT Hardware", costCentre: "CC-3000 — IT Infrastructure" }); assert.deepEqual([w.chart, w.codes], [null, {}]);
  const c = workOut([india], { ask: true, chartId: "in", category: "IT Hardware" }); assert.deepEqual([c.codes, c.open.length], [{}, 2]);
  assert.equal(suggested(india, india.parts[1], { category: "IT Hardware" }), "5100"); assert.equal(centreOf({ chart: india, codes: { "1": "CC-1000" } }), "CC-1000 — Finance"); assert.equal(centreOf({ chart: india, codes: {} }), null); assert.equal(centreOf({ chart: null, codes: {} }), undefined);
});
