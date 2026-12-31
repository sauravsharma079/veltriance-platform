import test from "node:test";
import assert from "node:assert/strict";
import { lastDay, parsePeriod } from "@/lib/date-phrase";
import { applyAnswer, asRequest, emptyDraft, hearByPattern, mergeHeard, nextAsk, pricedAs, putLine, removeLine, reopen, skipAsk, type Draft, type DraftLine, type Facts } from "@/lib/intake/draft";
import { asKind, blankLine, lineProblem, sentLine } from "@/components/LineFields";
import { chargeFor, dueAfterGoods, dueDate, endFrom, howMuch, kindOf, periodOf, progressOf, termsOf, inOrder } from "@/lib/lines";
import { orderHeadline } from "@/lib/order-journey";

const now = new Date("2026-12-31T10:00:00Z"), D = (s: string) => new Date(`${s}T00:00:00Z`), iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const F: Facts = { categories: ["Facilities"], addresses: [], costCenters: [], questions: [], catalog: {}, suppliers: [{ label: "Acme", value: "s2" }] };
const goods: DraftLine = { description: "Air conditioner", quantity: 4, unit: null, unitPrice: 45000, service: false, fixed: false };
const work: DraftLine = { description: "Installation", quantity: 1, unit: null, unitPrice: 20000, service: true, fixed: true };
const draft = (...lines: DraftLine[]): Draft => ({ ...emptyDraft("INR"), title: "Cooling", category: "Facilities", lines, supplier: { kind: "file", id: "s1", name: "Dell", pending: false }, deliveryLocation: "Pune", requiredDate: null, reason: "Summer" });
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test("when a service runs, in people's own words", () => {
  const p = (t: string) => { const x = parsePeriod(t, now); return [iso(x.start), iso(x.end)]; };
  assert.deepEqual(p("1 February to 31 July"), ["2027-02-01", "2027-07-31"]); assert.deepEqual(p("March for six months"), ["2027-03-01", "2027-08-31"]);
  assert.deepEqual(p("next month"), ["2027-01-01", null]); assert.deepEqual(p("in 2 weeks for 3 months"), ["2027-01-14", "2027-04-13"]);
  assert.deepEqual(p("1 to 15 March"), ["2027-03-01", "2027-03-15"]); assert.deepEqual(p("1 nov to 31 jan"), ["2027-11-01", "2028-01-31"]);
  assert.deepEqual(p("until end of June"), [null, "2027-06-30"]); assert.deepEqual(p("whenever suits"), [null, null]); assert.equal(parsePeriod("6 months", now).span!.n, 6);
  assert.equal(iso(lastDay(D("2027-01-31"), { n: 1, unit: "month" })), "2027-02-28"); assert.equal(iso(endFrom(D("2027-02-01"), 6, "months")), "2027-07-31"); assert.equal(endFrom(D("2027-02-01"), 40, "hours"), null);
});
test("how much, when and how far along, in words", () => {
  assert.equal(howMuch({ quantity: "6", unit: "Month" }), "6 months"); assert.equal(howMuch({ quantity: 1, unit: "hrs" }), "1 hour"); assert.equal(howMuch({ quantity: 8, unit: "kg" }), "8 kg"); assert.equal(howMuch({ quantity: 1, pricingType: "AMOUNT" }), "Fixed price"); assert.equal(chargeFor(false, "visits"), "other");
  assert.equal(periodOf({ startDate: D("2027-02-01"), endDate: D("2027-07-31") }), "1 Feb to 31 Jul 2027"); assert.equal(periodOf({ startDate: "2027-02-01" }), "From 1 Feb 2027"); assert.equal(periodOf({}), null);
  const l = { itemType: "SERVICES", pricingType: "QUANTITY", unit: "months", quantity: 6 };
  assert.equal(progressOf({ ...l, received: 2 }, now), "2 of 6 months done"); assert.equal(progressOf({ ...l, quantity: 1, pricingType: "AMOUNT", received: 0.5 }, now), "50% done"); assert.equal(progressOf({ ...l, received: 0, startDate: D("2027-02-01") }, now), "Not started yet"); assert.equal(progressOf({ ...l, received: 6 }, now), "Done");
  assert.equal(progressOf({ ...l, itemType: "GOODS", unit: null, received: 0 }, now), "Not delivered yet"); assert.deepEqual(termsOf({ itemType: "GOODS", scope: "x" }), []);
});
test("an order is due when its goods are, then when its work ends", () => {
  const s = { itemType: "SERVICES", startDate: D("2027-02-01"), endDate: D("2027-07-31") }, g = { itemType: "GOODS" };
  assert.equal(kindOf([g, s]), "both"); assert.equal(iso(dueDate(null, [s])), "2027-07-31"); assert.equal(iso(dueDate(D("2027-01-20"), [g, s])), "2027-01-20"); assert.equal(dueDate(null, [g, s]), null); assert.equal(iso(dueDate(D("2027-03-15"), [{ itemType: "SERVICES" }])), "2027-03-15");
  const at = (goodsIn: number) => iso(dueAfterGoods([{ ...g, quantity: 4, receivedQty: goodsIn }, { ...s, quantity: 1, receivedQty: 0 }], D("2027-01-20")));
  assert.equal(at(4), "2027-07-31"); assert.equal(at(3), null);
  const o = { status: "RECEIVED", createdAt: now, issuedAt: now, acknowledgedAt: now, expectedDelivery: null, changeOrderNumber: 0, createdBy: { name: "A" }, supplier: { name: "Acme" }, receipts: [], invoices: [] };
  assert.equal(orderHeadline({ ...o, lineItems: [s] }), "The work is done"); assert.equal(orderHeadline({ ...o, lineItems: [g] }), "Everything has arrived");
});
test("a service is asked when it runs, goods where and by when", () => {
  const ask = nextAsk(draft(work), F)!; assert.equal(ask.field, "start");
  const some = applyAnswer(draft(work), "start", `${soon(10)} to ${soon(40)}`, F)!.draft; assert.deepEqual([some.lines[0].startDate, some.lines[0].endDate], [soon(10), soon(40)]);
  const begun = applyAnswer(draft(work), "start", soon(10), F)!.draft; assert.equal(nextAsk(begun, F)!.field, "end");
  assert.equal(applyAnswer(begun, "end", "one-off", F)!.draft.lines[0].endDate, soon(10)); assert.equal(applyAnswer(begun, "end", soon(2), F)!.notes.length, 1);
  assert.equal(nextAsk(some, F)!.field, "scope:0"); assert.equal(applyAnswer(some, "scope:0", "Remove the old units and fit new ones", F)!.draft.lines[0].scope, "Remove the old units and fit new ones");
  assert.equal(nextAsk(skipAsk(some, "scope:0"), F), null);
  assert.equal(nextAsk({ ...draft(work), requiredDate: soon(20) }, F)!.field, "scope:0", "a date it's needed by is enough");
  // Both: the goods first, then the work, by name.
  const both = draft(goods, work); assert.match(nextAsk(both, F)!.text, /the goods by/); assert.match(nextAsk({ ...both, requiredDate: soon(9) }, F)!.text, /"Installation" start/);
  assert.equal(nextAsk({ ...draft({ ...work, fixed: false, quantity: 6, unit: "months" }) }, F)!.field, "start");
  const months = applyAnswer(draft({ ...work, fixed: false, quantity: 6, unit: "months" }), "start", "next month", F)!.draft; assert.ok(months.lines[0].endDate, "six months from the start says when it ends"); assert.equal(nextAsk(months, F), null);
});
test("items are added, changed, switched and removed by hand", () => {
  let d: Draft = { ...draft(goods), title: "Air conditioner", skipped: ["price:0", "start"] };
  d = putLine(d, 1, work); assert.deepEqual([d.lines.length, d.title, d.skipped], [2, "Air conditioner, Installation", ["price:0"]]);
  const goodsNow = putLine({ ...d, lines: [goods, { ...work, startDate: soon(3), scope: "All of it" }] }, 1, { ...work, service: false, startDate: soon(3), scope: "All of it" }).lines[1]; assert.deepEqual([goodsNow.fixed, goodsNow.startDate, goodsNow.scope], [false, null, null]);
  const cat = { ...goods, sku: "AC-1", supplierId: "s9", supplierName: "Cool Co" }; assert.equal(putLine(draft(cat), 0, { ...cat, unitPrice: 1 }).lines[0].supplierId, null); assert.equal(putLine(draft(cat), 0, { ...cat, quantity: 9 }).lines[0].supplierId, "s9");
  assert.deepEqual(removeLine(d, 0).lines.map(l => l.description), ["Installation"]);
});
test("one item can come from someone else", () => {
  const open = reopen(draft(goods, work), "lineSupplier:1"), ask = nextAsk({ ...open, requiredDate: soon(9) }, F)!; assert.equal(ask.field, "lineSupplier:1"); assert.equal(skipAsk(open, ask.field).unclear, null);
  const d = draft(goods, { ...work, supplierName: "Fit Right" }), sent = asRequest(d).lineItems; assert.equal(nextAsk({ ...d, requiredDate: soon(9) }, F)!.field, "lineEmail:1");
  assert.equal(sent[0].supplierId, "s1"); assert.equal(sent[1].supplierId, null); assert.deepEqual((sent[1] as { newSupplier?: unknown }).newSupplier, { name: "Fit Right", email: null });
});
test("what's heard: both kinds, their dates, and nothing lost on the next message", () => {
  const h = { lines: [{ description: "Air conditioner", quantity: 4, unitPrice: 45000, service: false }, { description: "Installation", quantity: 1, unitPrice: 20000, service: false, fixed: true, startDate: soon(10), endDate: "2 weeks" }] };
  const d = mergeHeard(emptyDraft("INR"), h, "4 air conditioners at 45,000 and installation for 20,000", F).draft;
  assert.deepEqual(d.lines.map(l => [l.service, l.fixed]), [[false, false], [true, true]]); assert.deepEqual([d.lines[1].startDate, d.lines[1].endDate], [soon(10), soon(23)]);
  const own = { ...d, lines: [d.lines[0], { ...d.lines[1], supplierName: "Fit Right", scope: "Fit all four" }], skipped: ["price:0"] };
  const more = mergeHeard(own, { lines: [...own.lines, { description: "Remote", quantity: 4, unitPrice: 500 }] }, "and 4 remotes at 500", F).draft;
  assert.deepEqual([more.lines[1].supplierName, more.lines[1].scope, more.lines[1].endDate, more.skipped], ["Fit Right", "Fit all four", soon(23), ["price:0"]]);
  assert.equal(mergeHeard(emptyDraft("INR"), { lines: [{ description: "Audit", service: true, fixed: true, startDate: "1 January 2020" }] }, "audit from 1 January 2020", F).notes.length, 1);
});
test("several items without AI, and none made up", () => {
  const read = (t: string) => hearByPattern(t, F).lines!.map(l => [l.description, l.quantity, l.unitPrice]);
  assert.deepEqual(read("10 laptops at 60k and 5 mice at 500"), [["Laptops", 10, 60000], ["Mice", 5, 500]]); assert.deepEqual(read("1,200 chairs, about 2,000 each"), [["Chairs", 1200, 2000]]);
  assert.deepEqual(read("10 laptops for our 2 teams and 5 managers"), [["Laptops", 10, null]]); assert.deepEqual(read("also add 12 desk lamps at 900"), [["Desk lamps", 12, 900]]);
  const c = hearByPattern("Office cleaning from March for 6 months at 9,000 per month from Sparkle Facilities", F); assert.deepEqual([c.supplierName, c.lines![0].quantity, c.lines![0].unit, c.lines![0].startDate, c.lines![0].service], ["Sparkle Facilities", 6, "months", "March", true]);
});
test("the shared fields: switching kinds keeps what fits, and says what's missing", () => {
  const s = asKind({ ...blankLine(), description: "Setup", quantity: "3", unit: "box" }, true); assert.deepEqual([s.fixed, s.quantity, s.unit], [true, "1", ""]);
  assert.equal(asKind({ ...blankLine(), quantity: "6", unit: "months" }, true).fixed, false); assert.equal(asKind({ ...s, scope: "x", startDate: "2027-01-01" }, false).startDate, "");
  assert.match(lineProblem(blankLine(true))!, /service/); assert.match(lineProblem({ ...s, startDate: "2027-02-02", endDate: "2027-02-01" })!, /before it starts/); assert.equal(lineProblem(s), null, "a price can be left out");
  assert.deepEqual([sentLine(s).pricingType, sentLine(s).quantity], ["AMOUNT", 1]); assert.ok(!("scope" in sentLine({ ...blankLine(), scope: "x" })));
});

test("lines can be read back in the order they were entered", () => {
  const saved = inOrder([{ d: "Desk" }, { d: "Chair" }, { d: "Cleaning" }]);
  assert.deepEqual([...saved].reverse().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map(l => l.d), ["Desk", "Chair", "Cleaning"]);
  assert.ok(saved[2].createdAt.getTime() <= Date.now());
});

// Replies the real AI gave on 31 December 2026. It calls nearly every price fixed.
const L = (description: string, quantity: number | null, unit: string | null, unitPrice: number | null, service: boolean, fixed: boolean, more = {}) => ({ description, quantity, unit, unitPrice, service, fixed, ...more });
test("something counted isn't one fixed price just because the AI says so", () => {
  const read = (lines: ReturnType<typeof L>[], said: string, d = emptyDraft("INR")) => mergeHeard(d, { lines }, said, F).draft;
  const said = "Office cleaning for 6 months from 1 February at 9,000 a month, floors and windows five days a week. Also 20 mops at 150 each";
  const c = read([L("Office cleaning, floors and windows five days a week", 6, "months", 9000, true, true, { startDate: soon(30), endDate: "6 months", scope: "floors and windows five days a week" }), L("Mop", 20, null, 150, false, true)], said);
  assert.deepEqual(c.lines.map(l => [l.description, l.quantity, l.unit, l.unitPrice, l.service, l.fixed]), [["Office cleaning", 6, "months", 9000, true, false], ["Mop", 20, null, 150, false, false]]);
  const ac = read([L("AC", 5, null, 45000, false, true), L("Installation", 5, null, 3000, true, true)], "Office ke liye 5 AC chahiye 45k each, aur unka installation bhi, 3k per AC");
  assert.deepEqual(ac.lines.map(l => [l.quantity, l.unitPrice, l.service, l.fixed]), [[5, 45000, false, false], [5, 3000, true, false]]);
  const pc = read([L("Laptop", 10, null, 60000, false, true), L("Setup", 1, null, 20000, true, true)], "10 laptops at 60,000 each from Dell, and setup by TechServe for 20,000");
  assert.deepEqual(pc.lines.map(l => [l.quantity, l.service, l.fixed]), [[10, false, false], [1, true, true]]);
  assert.deepEqual(pricedAs(L("Projector", 1, null, 30000, false, true), "a projector for 30,000"), { service: false, fixed: false }, "one of something isn't a service");
  // Turning six months into one price is believed when they say it.
  assert.equal(read([L("Office cleaning", 6, "months", 50000, true, true)], "make the cleaning a fixed price of 50,000", c).lines[0].quantity, 1);
  assert.equal(read([L("Setup", 1, null, 25000, true, true)], "make setup 25,000", { ...pc, lines: [pc.lines[1]] }).lines[0].fixed, true);
});
test("harder messages without AI", () => {
  const read = (t: string) => { const h = hearByPattern(t, F); return h.lines!.map(l => [l.description, l.quantity ?? null, l.unit ?? null, l.unitPrice, !!l.service, !!l.fixed, l.supplierName ?? h.supplierName ?? null]); };
  assert.deepEqual(read("10 laptops at 60,000 each from Dell, and setup by TechServe for 20,000"), [["Laptops", 10, null, 60000, false, false, "Dell"], ["Setup", 1, null, 20000, true, true, "TechServe"]]);
  assert.deepEqual(read("Office cleaning for 6 months from 1 February at 9,000 a month")[0].slice(0, 6), ["Office cleaning", 6, "months", 9000, true, false]);
  assert.deepEqual(read("A consultant for 40 hours at 2,500 an hour, and 3 projectors").map(l => l.slice(0, 6)), [["Consultant", 40, "hours", 2500, true, false], ["Projectors", 3, null, null, false, false]]);
  assert.deepEqual(read("10 laptops for the design team, 5 mice").map(l => l.slice(0, 2)), [["Laptops", 10], ["Mice", 5]]);
  assert.equal(read("cleaning and maintenance at 9,000 a month").length, 1);
});
