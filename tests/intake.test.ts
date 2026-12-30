import test from "node:test";
import assert from "node:assert/strict";
import { isPast, parseRequiredDate } from "@/lib/date-phrase";
import { matchSuppliers } from "@/lib/intake/supplier-match";
import { applyAnswer, asRequest, namesEvent, oneCurrency, emptyDraft, hearByPattern, mergeHeard, nextAsk, parseAmount, reopen, skipAsk, type Draft, type Facts } from "@/lib/intake/draft";
import { onboardingStart } from "@/lib/intake/onboarding";
import { mayRelease } from "@/lib/intake/release";
import { approvalRows } from "@/lib/approval-matrix";
import { evaluatePolicies } from "@/lib/policy";
import { linkFor } from "@/lib/agents/definitions/supplier-invitations";
import { carried, carry, stripQuoted } from "@/lib/inbound-verify";
import { headline, journey } from "@/lib/requisition-journey";
import { intentOf } from "@/lib/assistant";

const now = new Date("2026-12-30T10:00:00Z"), on = (s: string) => parseRequiredDate(s, now)?.toISOString().slice(0, 10) ?? null;
test("dates: people's own words, and never a day that has gone or doesn't exist", () => {
  const want: Record<string, string | null> = { "March 15": "2027-03-15", "15/03/2027": "2027-03-15", "03/25/2027": "2027-03-25", "1st of Jan": "2027-01-01", "end of month": "2026-12-31", "next friday": "2027-01-01", "two weeks": "2027-01-13", "in a month": "2027-01-30", "end of march": "2027-03-31", asap: "2026-12-30", "2027-01-05": "2027-01-05", "31 Feb": null, soonish: null };
  for (const [k, v] of Object.entries(want)) assert.equal(on(k), v, k);
  assert.ok(isPast(new Date("2026-12-01T00:00:00Z"), now)); assert.ok(!isPast(new Date("2026-12-30T00:00:00Z"), now));
});
test("amounts as people write them", () => {
  assert.deepEqual(parseAmount("₹1.5 lakh"), { value: 150000, currency: "INR" }); assert.equal(parseAmount("about 60k each")!.value, 60000); assert.equal(parseAmount("$1,200.50")!.currency, "USD"); assert.equal(parseAmount("no idea"), null);
});
test("the same company however it's written, and a question when it's only close", () => {
  const s = ["Acme Pvt. Ltd.", "Dell Technologies", "Orchid Seating", "Tata Steel"].map(name => ({ name })), m = (n: string) => { const r = matchSuppliers(n, s); return [r.exact.length, r.close.length]; };
  assert.deepEqual(m("ACME Limited"), [1, 0]); assert.deepEqual(m("Dell"), [0, 1]); assert.deepEqual(m("Orchid Seatings"), [0, 1]); assert.deepEqual(m("Tata Motors"), [0, 0]); assert.deepEqual(m("Ltd"), [0, 0]);
});

const F: Facts = { categories: ["IT Hardware", "Facilities"], addresses: ["Pune office", "Mumbai office"], costCenters: [], questions: [], catalog: {}, suppliers: [] };
const full = (): Draft => ({ ...emptyDraft("INR"), title: "Laptops", category: "IT Hardware", lines: [{ description: "Laptop", quantity: 10, unit: null, unitPrice: 60000, service: false, fixed: false }], supplier: { kind: "file", id: "s1", name: "Dell", pending: false }, deliveryLocation: "Pune office", requiredDate: "2027-03-15", reason: "New team" });
test("asks only for what's missing, in order, and stops when it has enough", () => {
  assert.equal(nextAsk(full(), F), null);
  assert.equal(nextAsk(emptyDraft("INR"), F)!.field, "what");
  assert.equal(nextAsk({ ...full(), category: null }, F)!.field, "category");
  const noPrice = reopen(full(), "price:0");
  assert.equal(nextAsk(noPrice, { ...F, catalog: { 0: [{ label: "Laptop A", value: "i1" }] } })!.field, "catalog:0");
  assert.equal(nextAsk(skipAsk(noPrice, "price:0"), F)?.field ?? null, null, "not knowing the price doesn't hold it up");
  assert.equal(nextAsk({ ...full(), supplier: { kind: "new", name: "Zeta", email: null } }, F)!.field, "supplierEmail");
  assert.equal(nextAsk(skipAsk({ ...full(), supplier: null }, "supplier"), F), null);
  const q = { fieldKey: "OS", name: "Which system", fieldType: "DROPDOWN", required: true, options: ["Mac", "Windows"], helpText: null };
  assert.equal(nextAsk(full(), { ...F, questions: [q] })!.field, "q:OS");
  assert.equal(applyAnswer(full(), "q:OS", "mac", { ...F, questions: [q] })!.draft.answers.OS, "Mac");
  assert.equal(applyAnswer(full(), "q:OS", "Linux", { ...F, questions: [q] })!.notes.length, 1);
});
test("answers: decimals survive, and a change of mind isn't taken as an answer", () => {
  const d = { ...full(), lines: [{ ...full().lines[0], quantity: null }] };
  assert.equal(applyAnswer(d, "quantity:0", "10.5", F)!.draft.lines[0].quantity, 10.5);
  assert.equal(applyAnswer(full(), "price:0", "6 lakh total", F)!.draft.lines[0].unitPrice, 60000);
  assert.equal(applyAnswer(full(), "reason", "actually make it 12 laptops", F), null);
  assert.equal(applyAnswer(full(), "date", "1 December 2020", F)!.notes.length, 1);
});
test("a whole message: a second item is added, and made-up figures aren't believed", () => {
  const two = mergeHeard(full(), { lines: [{ description: "Laptop" }, { description: "Mouse", quantity: 10, unitPrice: 500 }] }, "also 10 mice at 500", F).draft;
  assert.equal(two.lines.length, 2); assert.equal(two.lines[0].unitPrice, 60000);
  const guess = mergeHeard(emptyDraft("INR"), { lines: [{ description: "Laptops", quantity: 25, unitPrice: 90000 }] }, "laptops for the team please", F).draft;
  assert.deepEqual([guess.lines[0].quantity, guess.lines[0].unitPrice], [null, null]);
  assert.equal(mergeHeard(full(), { category: "Snacks" }, "snacks", F).draft.category, "IT Hardware", "only categories this workspace has");
});
test("without AI, plain messages are still understood", () => {
  const h = hearByPattern("10 laptops from Dell India, about 60,000 each, by 15 March for the design team", F);
  assert.deepEqual([h.supplierName, h.requiredDate, h.reason, h.lines![0].description, h.lines![0].quantity, h.lines![0].unitPrice], ["Dell India", "15 March", "the design team", "Laptops", 10, 60000]);
  const mail = hearByPattern("Hi team,\nCould you please get 200 branded notebooks for the March conference? Last year we paid about 120 apiece.\nThanks,\nPriya\nMarketing | +91 98765 43210", F);
  assert.deepEqual([mail.lines![0].description, mail.lines![0].quantity, mail.lines![0].unitPrice, mail.reason], ["Branded notebooks", 200, 120, "the March conference"]);
  assert.equal(hearByPattern("5 iPhone cases", F).lines![0].description, "iPhone cases");
  assert.equal(hearByPattern("MacBook Pro 14", F).lines![0].quantity, null);
});
test("a new supplier goes along with the request", () => {
  const r = asRequest({ ...full(), supplier: { kind: "new", name: "Zeta", email: "a@zeta.example" } });
  assert.deepEqual(r.lineItems[0].newSupplier, { name: "Zeta", email: "a@zeta.example" }); assert.equal(r.lineItems[0].supplierId, null);
});

const org = (autonomy: string, mods: string[]) => ({ agentAutonomy: autonomy, licensedModules: mods, licenseExpiresAt: null }) as never;
test("how onboarding begins depends on the plan, the setting and the address", () => {
  const all = ["INTAKE_TO_PO", "SUPPLIER_RISK", "AGENTS"];
  assert.equal(onboardingStart(org("AUTO", all), true), "sends-itself"); assert.equal(onboardingStart(org("SUGGEST", all), true), "waits-for-ok");
  assert.equal(onboardingStart(org("AUTO", all), false), "needs-address"); assert.equal(onboardingStart(org("AUTO", ["INTAKE_TO_PO", "SUPPLIER_RISK"]), true), "by-hand");
});
test("invitations: once, then reminders with a limit, and nobody who isn't needed", () => {
  const s = { contactEmail: "a@b.co", portalInvitedAt: null as Date | null, portalSubmittedAt: null as Date | null, onboardingReminders: 0, lastOnboardingReminderAt: null, requestStatuses: ["MANAGER_APPROVAL"] }, ago = (d: number) => new Date(now.getTime() - d * 86_400_000);
  assert.equal(linkFor(s, now), "invitation"); assert.equal(linkFor({ ...s, requestStatuses: [] }, now), "invitation");
  assert.equal(linkFor({ ...s, requestStatuses: ["DRAFT", "REJECTED"] }, now), null); assert.equal(linkFor({ ...s, contactEmail: null }, now), null);
  assert.equal(linkFor({ ...s, portalInvitedAt: ago(2) }, now), null); assert.equal(linkFor({ ...s, portalInvitedAt: ago(5) }, now), "reminder");
  assert.equal(linkFor({ ...s, portalInvitedAt: ago(40), onboardingReminders: 4 }, now), null); assert.equal(linkFor({ ...s, portalInvitedAt: ago(5), portalSubmittedAt: ago(1) }, now), null);
});
test("a held order goes out by itself only as it was approved", () => {
  const o = { totalAmount: 100, requisition: { totalAmount: 100 }, lineItems: [{ lineTotal: 100 }] };
  assert.ok(mayRelease(o)); assert.ok(!mayRelease({ ...o, totalAmount: 120 })); assert.ok(!mayRelease({ ...o, lineItems: [{ lineTotal: 100 }, { lineTotal: 0 }] })); assert.ok(!mayRelease({ ...o, requisition: null }));
});
test("nothing without a price is waved through", () => {
  const rule = [{ id: "r", name: "Small", type: "AUTO_APPROVE", params: { maxAmount: 1000, categories: [], requirePreferredSupplier: false }, active: true }] as never;
  const run = (unpriced: boolean, supplierIds = ["s"]) => evaluatePolicies(rule, { amount: 0, currency: "INR", category: "X", department: null, requestorId: "u", supplierIds, unpriced }, { suppliers: { s: { status: "ACTIVE", preferred: true } }, contractedSupplierIds: [], recent: [] }, [], null);
  assert.equal(run(false).autoApproved, true); assert.equal(run(true).autoApproved, false); assert.ok(run(true).steps.some(s => s.stepType === "PROCUREMENT"));
  assert.equal(run(false, ["s", "new:zeta"]).autoApproved, false, "nor anything from someone nobody has approved");
});
test("named approvers each get their own row, and the manager's step goes to the manager", () => {
  const rows = approvalRows([{ stepType: "CUSTOM", stepLabel: null, sequence: 1, assignedUserId: null, approverUserIds: ["a", "b"], approverMode: "ALL" }, { stepType: "MANAGER", stepLabel: null, sequence: 2, assignedUserId: null, approverUserIds: [], approverMode: "ANY" }], "boss", "me");
  assert.deepEqual(rows.map(r => [r.sequence, r.approverId, r.approverMode]), [[1, "a", "ALL"], [1, "b", "ALL"], [2, "boss", "ANY"]]);
});
test("whoever made the request is never asked to approve it", () => {
  const s = (stepType: string, approverUserIds: string[], assignedUserId: string | null = null) => ({ stepType, stepLabel: null, sequence: 1, assignedUserId, approverUserIds, approverMode: "ALL" }) as never;
  const who = (step: never, boss: string | null = "boss") => approvalRows([step], boss, "me").map(r => r.approverId);
  assert.deepEqual(who(s("CUSTOM", ["me", "a"])), ["a"]); assert.deepEqual(who(s("CUSTOM", ["me"])), [null]); assert.deepEqual(who(s("FINANCE", [], "me")), [null]);
  assert.deepEqual(who(s("MANAGER", [], "me")), ["boss"]); assert.deepEqual(who(s("MANAGER", []), "me"), [null]);
});
test("a reply to our question brings the first message with it", () => {
  const first = "10 laptops from Dell\nfor design", ours = `I still need the price.\n\n${carry(first)}`;
  const reply = `about 60000 each\n\nOn Wed, 30 Dec 2026, Ocriwa wrote:\n${ours.split("\n").map(l => `> ${l}`).join("\n")}`;
  assert.equal(stripQuoted(reply), "about 60000 each"); assert.equal(carried(reply), first); assert.equal(carried("just a new message"), null);
});
test("the request page says it's waiting for the supplier to be approved", () => {
  const r = { status: "PO_CREATED", createdAt: now, submittedAt: now, requireSourcing: false, sourcingEventId: null, requestor: { name: "A" }, approvalSteps: [], suppliers: [{ id: "s", name: "Zeta", status: "PENDING_APPROVAL", portalInvitedAt: now, portalSubmittedAt: null }], purchaseOrders: [{ id: "p", poNumber: "PO-1", status: "DRAFT", expectedDelivery: null, supplier: { name: "Zeta", status: "PENDING_APPROVAL" } }] };
  assert.match(headline(r), /once Zeta is approved/); const j = journey(r, { orders: false, sourcing: false });
  assert.ok(j.some(i => i.title === "Onboarding Zeta" && i.state === "now")); assert.ok(!j.some(i => /Ready to send/.test(i.detail ?? "")));
});
test("the helper knows what it's being asked", () => {
  const k = (t: string) => { const i = intentOf(t); return i.kind === "record" ? i.ref : i.kind; };
  assert.equal(k("where is req-2026-12"), "REQ-2026-00012"); assert.equal(k("What's waiting for me?"), "approvals"); assert.equal(k("Where are my requests?"), "mine"); assert.equal(k("Who approves what I buy?"), "rules");
  assert.equal(k("I need 10 laptops"), "buy"); assert.equal(k("hello"), "unknown");
});

test("a price range uses the higher figure", () => {
  for (const [t, v] of [["50-60k", 60000], ["between 50 and 60 thousand", 60000], ["₹45,000 to 50,000", 50000], ["1 to 1.5 lakh", 150000], ["60000", 60000], ["60k each", 60000]] as const) assert.equal(parseAmount(t)!.value, v, t);
  const got = applyAnswer(reopen(full(), "price:0"), "price:0", "not sure, somewhere between 50 and 60 thousand", F)!;
  assert.equal(got.draft.lines[0].unitPrice, 60000); assert.equal(got.notes.length, 1);
});
test("two currencies are never added together", () => {
  const L = (description: string, unitPrice: number, currency: string | null) => ({ description, quantity: 1, unitPrice, currency });
  const mixed = mergeHeard(emptyDraft("INR"), { currency: "INR", lines: [L("Server", 4000, "USD"), L("Keyboard", 1500, "INR")] }, "a server at $4000 and a keyboard at ₹1500", F);
  assert.deepEqual([mixed.draft.currency, ...mixed.draft.lines.map(l => l.unitPrice), mixed.notes.length], ["USD", 4000, null, 1]);
  // Adding a dollar item to a rupee request leaves the rupee prices alone.
  const added = mergeHeard(full(), { currency: "USD", lines: [{ description: "Laptop", quantity: 10, unitPrice: 60000 }, L("Server", 4000, "USD")] }, "add a server at $4000", F).draft;
  assert.deepEqual([added.currency, ...added.lines.map(l => l.unitPrice)], ["INR", 60000, null]);
  // Changing the only price to dollars changes the request.
  assert.equal(mergeHeard(full(), { currency: "USD", lines: [{ description: "Laptop", quantity: 10, unitPrice: 700, currency: "USD" }] }, "make it $700 each", F).draft.currency, "USD");
  assert.equal(mergeHeard(full(), { currency: "USD", lines: [{ description: "Laptop", quantity: 10, unitPrice: 60000 }] }, "sorry, 60000 dollars", F).draft.currency, "USD");
  const two = { ...full(), lines: [...full().lines, { ...full().lines[0], description: "Mouse", unitPrice: null }] };
  assert.equal(applyAnswer(two, "price:1", "$10", F)!.draft.currency, "INR");
  assert.deepEqual(oneCurrency([L("A", 5, null)], "eur", "INR"), { currency: "EUR", other: [] });
});

test("an event's name isn't a deadline", () => {
  assert.ok(namesEvent("March", "200 notebooks for the March conference"));
  for (const [d, m] of [["March", "laptops in March"], ["March", "notebooks for the March conference, by March"], ["15 March", "for the March conference, 15 March"], ["next month", "for the March conference next month"]]) assert.ok(!namesEvent(d, m), m);
});
