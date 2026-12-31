import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalFacts, beforeApproval, beforeSharing, contractHeadline, contractJourney, ending, gapsIn, ourTurn } from "@/lib/contract-rules";
import { keepTheRest, partsOf } from "@/lib/contract-clauses";
import { givesAway, NAMES_IT, withoutMarkup } from "@/lib/contract-private";
import { describeAction } from "@/lib/agents/describe";
import { beforeSending, canReopen, sourcingHeadline, sourcingJourney, type EventView } from "@/lib/sourcing-rules";

const now = new Date("2027-03-10T10:00:00Z"), days = (n: number) => new Date(now.getTime() + n * 86_400_000);
const invite = (id: string, over: object = {}) => ({ id, name: `Supplier ${id}`, status: "INVITED", invitedAt: days(-2), quoted: false, ...over });
const event = (over: Partial<EventView> = {}): EventView => ({ status: "OPEN", createdAt: days(-3), deadline: days(4), owner: { name: "Kim" }, items: 2, invites: [invite("a"), invite("b")], awardedInviteId: null, awardedAt: null, ...over });

test("a request for quotes says what's missing before it can be sent", () => {
  assert.deepEqual(beforeSending({ items: 0, invites: [], deadline: null }, now).map(c => c.done), [false, false, false]);
  assert.deepEqual(beforeSending({ items: 1, invites: [1], deadline: days(1) }, now).map(c => c.done), [true, true, true]);
  assert.match(beforeSending({ items: 1, invites: [1], deadline: days(-1) }, now)[2].text, /has passed/);
});

test("only a request nobody quoted for can be opened again", () => {
  assert.equal(canReopen({ status: "EVALUATION" }, 0), true);
  assert.equal(canReopen({ status: "EVALUATION" }, 1), false);
  for (const status of ["DRAFT", "OPEN", "AWARDED", "CANCELLED"]) assert.equal(canReopen({ status }, 0), false);
});

test("a request for quotes tells its story", () => {
  assert.equal(sourcingHeadline(event()), "Waiting for 2 suppliers to reply");
  assert.equal(sourcingHeadline(event({ invites: [invite("a", { quoted: true }), invite("b")] })), "1 of 2 have sent a quote");
  assert.equal(sourcingHeadline(event({ invites: [invite("a", { quoted: true }), invite("b", { status: "DECLINED" })] })), "Everyone has replied");
  assert.equal(sourcingHeadline(event({ status: "EVALUATION" })), "No quotes came in");
  assert.equal(sourcingJourney(event({ status: "EVALUATION" }), now).find(s => s.key === "quotes")?.state, "stopped");
  const won = event({ status: "AWARDED", awardedInviteId: "a", awardedAt: days(0), invites: [invite("a", { quoted: true }), invite("b")] });
  assert.equal(sourcingHeadline(won), "Supplier a was chosen");
  assert.equal(sourcingJourney(won, now).at(-1)?.state, "now");
  assert.deepEqual(sourcingJourney({ ...won, order: { id: "o", poNumber: "PO-1" } }, now).at(-1), { key: "order", state: "done", title: "PO-1", detail: "Order", href: "/dashboard/purchase-orders/o" });
  // Cancelled before anyone was asked: it was never sent.
  assert.deepEqual(sourcingJourney(event({ status: "CANCELLED", invites: [invite("a", { invitedAt: null })] }), now).map(s => s.key), ["made", "cancelled"]);
});

const text = "This agreement is made between the two parties named below.";
const base = { type: "MSA", supplier: { name: "Acme", status: "ACTIVE" }, signatories: [{ party: "BUYER" }, { party: "SUPPLIER" }] };
const open = (c: Parameters<typeof beforeApproval>[0], t = text) => beforeApproval(c, t).filter(i => !i.done).map(i => i.key);

test("a contract isn't put to an approver who couldn't approve it", () => {
  assert.deepEqual(open(base), []);
  assert.deepEqual(open({ ...base, supplier: null, signatories: [] }, ""), ["text", "supplier", "theirs", "ours"]);
  assert.deepEqual(open({ ...base, signatories: [{ party: "SUPPLIER" }] }), ["ours"]);
  assert.deepEqual(open({ ...base, supplier: { name: "Acme", status: "PENDING_APPROVAL" } }), ["ready"]);
  assert.deepEqual(open({ ...base, type: "NDA", supplier: { name: "Acme", status: "PENDING_APPROVAL" } }), []); // signed before onboarding
  assert.deepEqual(open({ ...base, type: "NDA", supplier: { name: "Acme", status: "BLOCKED" } }), ["ready"]);
  // Sharing a draft needs less.
  assert.ok(beforeSharing(beforeApproval({ ...base, supplier: null, signatories: [{ party: "SUPPLIER" }] }, text)).every(i => i.done));
});

const contract = (over: object = {}) => ({ status: "DRAFT", type: "MSA", value: 5000, currency: "INR", createdAt: days(-9), startDate: days(-1), endDate: days(100) as Date | null, noticeDays: 60, autoRenew: false, approvedAt: null, publishedAt: null, terminatedAt: null, owner: { name: "Kim" }, supplier: { name: "Acme", status: "ACTIVE", riskLevel: "LOW" as string | null }, signatories: [{ party: "BUYER", name: "Kim", status: "SIGNED" }, { party: "SUPPLIER", name: "Lee", status: "PENDING" }], versions: [{ source: "HUMAN", createdByName: "Kim" }], ...over });

test("a contract tells its story", () => {
  assert.equal(contractHeadline(contract({ status: "NEGOTIATION" }), now), "Acme is reading it");
  const back = contract({ status: "NEGOTIATION", versions: [{ source: "SUPPLIER", createdByName: "Lee" }, { source: "HUMAN", createdByName: "Kim" }] });
  assert.equal(ourTurn(back), true);
  assert.equal(contractHeadline(back, now), "Lee sent changes to look at");
  assert.equal(contractHeadline(contract({ status: "PENDING_SIGNATURE" }), now), "1 of 2 have signed");
  assert.deepEqual(contractJourney(contract({ status: "PENDING_SIGNATURE" }), now).map(s => [s.key, s.state]), [["made", "done"], ["approve", "done"], ["sign", "now"], ["end", "next"]]);
  assert.equal(contractJourney(contract({ status: "TERMINATED" }), now).at(-1)?.state, "stopped");
  assert.equal(contractJourney(contract({ status: "CANCELLED" }), now).at(-1)?.state, "stopped");
});

test("a contract comes up in time to give notice", () => {
  const live = (end: Date | null, noticeDays = 60) => ending({ status: "ACTIVE", endDate: end, noticeDays }, now);
  assert.equal(live(days(100))?.soon, false);
  assert.equal(live(days(85))?.soon, true);
  assert.equal(live(days(85))?.noticePassed, false);
  assert.equal(live(days(40))?.noticePassed, true);
  assert.equal(live(null), null);
  assert.equal(ending({ status: "DRAFT", endDate: days(10), noticeDays: 60 }, now), null);
});

test("an approver is told what's unusual", () => {
  const warned = (c: object, t = text) => approvalFacts(contract(c), t).filter(f => f.warn).map(f => f.text);
  assert.deepEqual(warned({}), []);
  assert.deepEqual(gapsIn("Sent to [SUPPLIER LEGAL ADDRESS] and [SUPPLIER LEGAL ADDRESS], see [note]"), ["[SUPPLIER LEGAL ADDRESS]"]);
  assert.match(warned({}, "Pay [CONTRACT VALUE]").join(), /gaps to fill in: \[CONTRACT VALUE\]/);
  assert.match(warned({ value: null, endDate: null, autoRenew: true, supplier: { name: "Acme", status: "ACTIVE", riskLevel: "HIGH" }, versions: [{ source: "SUPPLIER", createdByName: "Lee" }] }).join("|"), /No value.*no end date.*Renews by itself.*high risk.*came from the supplier/);
});

const PAY = { title: "Payment terms", body: "The Buyer shall pay each undisputed invoice within forty-five (45) days of receiving it.", fallbackBody: "The Buyer shall pay each undisputed invoice within twenty-one (21) days of receiving it.", guidance: "Our real limit is 14 days." };
const CAP = { title: "Limit of liability", body: "Each party's liability is limited to 100% of the fees paid.", fallbackBody: "Each party's liability is limited to three hundred per cent (300%) of the fees paid, up to INR 5,00,000.", guidance: null };
const both = [PAY, CAP], standard = both.map(c => c.body).join("\n");

test("what we'd settle for is caught on its way to a supplier", () => {
  assert.deepEqual(givesAway(standard, both, standard, true), []);
  // As the AI really wrote it: other dashes, inside a table.
  assert.deepEqual(givesAway("| Payment | The Buyer shall pay each undisputed invoice within twenty\u2011one (21) days of receiving it. |", both, standard), ["Payment terms"]);
  assert.deepEqual(givesAway("We could pay in 21 days.", both, standard, true), ["Payment terms"]);
  assert.deepEqual(givesAway("We could go to 14 days, or 300 per cent.", both, standard, true), ["Payment terms", "Limit of liability"]);
  assert.deepEqual(givesAway("At most INR 500,000.", both, standard, true), ["Limit of liability"]);
});

test("what the supplier already said or saw isn't a secret", () => {
  assert.deepEqual(givesAway("You asked for 21 days. We can't agree to that.", both, `${standard}\nSUPPLIER: we need 21 days`, true), []);
  assert.deepEqual(givesAway("Clause 21 stays. Deliver within 10 days.", both, standard, true), []);
  assert.deepEqual(givesAway(PAY.fallbackBody, [CAP], `${standard}\n${PAY.fallbackBody}`), []);
  assert.ok(NAMES_IT.test("Our fall-back wording") && NAMES_IT.test("Approved fallback") && NAMES_IT.test("SCHEDULE: ALTERNATIVE WORDING") && !NAMES_IT.test("An alternative delivery date may be agreed") && !NAMES_IT.test("Payment falls due in 45 days"));
});

test("a contract is kept as plain text", () => {
  assert.equal(withoutMarkup("### 1. Payment\n4.1 **Terms**: 45 days.  \n\n---\n\nSigned: ______\n2 * 3"), "1. Payment\n4.1 Terms: 45 days.\n\nSigned: ______\n2 * 3");
});

test("a person deciding sees where we give way, and everything suppliers would read", () => {
  assert.match(describeAction({ tool: "propose_revision", input: { contractId: "c", changeNote: "x", body: "y", concede: ["Payment terms"] } }).note!, /gives way on Payment terms/);
  assert.equal(describeAction({ tool: "propose_revision", input: { contractId: "c", changeNote: "x", body: "y" } }).note, undefined);
  const items = describeAction({ tool: "propose_items", input: { eventId: "e", items: [{ quantity: 2, unit: "pcs", description: "Coffee table", specification: "Glass top optional" }], questions: [{ text: "How long is the warranty?", required: true }] } });
  assert.match(items.body!, /2 pcs × Coffee table: Glass top optional\n\nQuestions they'd answer:\nHow long is the warranty\?/);
});

const DEAL = "SUPPLY AGREEMENT\n\n1. GOODS\n40 chairs:\n1. oak\n5. pine\n\n2. DELIVERY\nDamaged goods are replaced within ten (10) days.\n2.1 To Pune.\n\n3. PAYMENT\nWithin 45 days.\n\n4. LAW\nIndia.\n\nIN WITNESS WHEREOF\n_______";

test("only the clauses it names can change", () => {
  assert.deepEqual(partsOf(DEAL).clauses.map(c => c.title), ["1. GOODS", "2. DELIVERY", "3. PAYMENT", "4. LAW"]);
  const said = DEAL.replace("SUPPLY AGREEMENT", "Agreement between [X]").replace("Damaged goods are replaced", "Goods damaged in transit are replaced").replace("45", "21").replace("India.", "Laws of India.").replace("_______", "Name: [NAME]");
  assert.equal(keepTheRest(DEAL, said, ["3. PAYMENT"]), DEAL.replace("45", "21"));
  assert.equal(keepTheRest(DEAL, said, [], ["Payment terms"]), DEAL.replace("45", "21"));
  assert.equal(keepTheRest(DEAL, said, ["clause 3"]), DEAL.replace("45", "21"));
});

test("a clause can be added or taken out, and the rest keep their words", () => {
  const added = DEAL.replace("2. DELIVERY", "2. ASSEMBLY\nDelivered assembled.\n\n3. DELIVERY").replace("Damaged", "Broken").replace("2.1", "3.1").replace("3. PAYMENT", "4. PAYMENT").replace("4. LAW", "5. LAW");
  assert.equal(keepTheRest(DEAL, added, ["ASSEMBLY"]), added.replace("Broken", "Damaged"));
  const gone = DEAL.replace("4. LAW\nIndia.\n\n", "");
  assert.equal(keepTheRest(DEAL, gone, ["LAW"]), gone);
  assert.throws(() => keepTheRest(DEAL, gone, ["PAYMENT"]), /left out "4. LAW"/);
  const slipped = (after: string) => DEAL.replace("IN WITNESS", `${after}\n\nIN WITNESS`);
  assert.equal(keepTheRest(DEAL, slipped("5. OPTIONS\nLiability up to 150%."), ["PAYMENT"]), DEAL);
  assert.throws(() => keepTheRest(DEAL, added, ["PAYMENT"]), /added "2. ASSEMBLY"/);
  assert.throws(() => keepTheRest(DEAL, DEAL, ["Insurance"]), /Use its own headings/);
});
