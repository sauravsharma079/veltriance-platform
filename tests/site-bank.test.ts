import { test } from "node:test";
import assert from "node:assert/strict";
import { threeWayMatch } from "@/lib/invoice-match";
import { routeFor } from "@/lib/agents/definitions/invoice-resolver";
import { accountText, approveProblem, bankCountry, bankForm, bankLines, billedBy, holdText, payee, readBank, sameBank } from "@/lib/site-bank";
import { setProblem } from "@/lib/supplier-sites-server";

const india = { country: "India", holder: "Nova Industries", bankName: "HDFC Bank", accountNumber: "5020 0012 3456 78", ifscCode: "hdfc0001234" };
const read = (x: object) => { const r = readBank(x); return r.ok === true ? r.details : r.error; };

test("an account is read the way its country writes it", () => {
  assert.deepEqual(read(india), { country: "India", holder: "Nova Industries", bankName: "HDFC Bank", number: "50200012345678", routing: "HDFC0001234", swift: null });
  assert.deepEqual(read({ country: "Germany", holder: "Nova GmbH", bankName: "Commerzbank", iban: "DE89 3704 0044 0532 0130 00", swiftCode: "COBADEFF" }), { country: "Germany", holder: "Nova GmbH", bankName: "Commerzbank", number: "DE89370400440532013000", routing: null, swift: "COBADEFF" });
  assert.match(String(read({ ...india, country: "Atlantis" })), /country/); assert.match(String(read({ ...india, holder: " " })), /holder/);
  assert.equal(read({ ...india, ifscCode: "" }), "Enter the IFSC code"); assert.match(String(read({ ...india, ifscCode: "HDFC1" })), /IFSC/);
  assert.match(String(read({ country: "Germany", holder: "x", bankName: "y", iban: "DE00370400440532013000", swiftCode: "COBADEFF" })), /IBAN/);
  for (const x of [null, "a", 4, { country: ["India"] }, { ...india, accountNumber: { a: 1 } }]) assert.equal(readBank(x).ok, false);
});
test("it goes back into the form unchanged, and is named by its last four", () => {
  const d = readBank(india); assert.ok(d.ok === true);
  const again = readBank(bankForm(d.details)); assert.ok(again.ok === true && sameBank(d.details, again.details));
  assert.equal(accountText(d.details), "HDFC Bank, ending 5678"); assert.deepEqual(bankLines(d.details).map(l => l[0]), ["Account holder", "Bank Name", "Account Number", "IFSC Code", "Country"]);
  assert.ok(!sameBank(d.details, { ...d.details, routing: "HDFC0009999" })); assert.equal(bankCountry("Pune", "India"), "India"); assert.equal(bankCountry(null, "France"), "Other");
});
test("whoever could have steered the money can't approve it", () => {
  const at = new Date("2027-01-02"), s = { status: "ACTIVE", contactChangedById: null, contactChangedAt: null };
  assert.match(approveProblem({ enteredById: "a", createdAt: at }, s, "a")!, /You entered/); assert.equal(approveProblem({ enteredById: "a", createdAt: at }, s, "b"), null);
  const moved = { ...s, contactChangedById: "b", contactChangedAt: new Date("2026-12-30") };
  assert.match(approveProblem({ enteredById: "a", createdAt: at }, moved, "b")!, /contact email/); assert.equal(approveProblem({ enteredById: "a", createdAt: at }, moved, "c"), null);
  assert.equal(approveProblem({ enteredById: "a", createdAt: new Date("2026-12-29") }, moved, "b"), null, "it was entered before the change");
  const old = { ...moved, contactChangedAt: new Date("2026-06-01") };
  assert.equal(approveProblem({ enteredById: "a", createdAt: at }, old, "b"), null, "long ago"); assert.ok(approveProblem({ enteredById: null, createdAt: at }, { ...old, status: "PENDING_APPROVAL" }, "b"), "still being approved: however long ago");
});

const site = (id: string, x = {}) => ({ id, name: id, isMain: false, takesOrders: true, getsPaid: false, active: true, ...x });
const main = site("main", { isMain: true }), pune = site("pune"), office = site("office", { takesOrders: false, getsPaid: true });
test("a bill is from the site that had the order, or from their accounts office", () => {
  assert.equal(billedBy([main, pune], "pune")?.id, "pune"); assert.equal(billedBy([main, pune, office], "pune")?.id, "office"); assert.equal(billedBy([main, pune, office], "main")?.id, "office");
  assert.equal(billedBy([main, { ...pune, getsPaid: true }, office], "pune")?.id, "pune", "paid itself");
  assert.equal(billedBy([main, pune, office, site("office 2", { takesOrders: false, getsPaid: true })], "pune")?.id, "pune", "two offices: no guessing");
  assert.equal(billedBy([main, pune, { ...office, active: false }], "pune")?.id, "pune"); assert.equal(billedBy([main, pune, office], null), null); assert.equal(billedBy([], "x"), null);
});
test("money goes to an approved account or nowhere", () => {
  const own = { id: "main", text: "A" }, acc = { id: "1", text: "B" };
  assert.deepEqual(payee(own, null), { kind: "account", account: own, site: null, waiting: false }); assert.deepEqual(payee(null, null), { kind: "none" });
  assert.deepEqual(payee(own, { ...pune, approved: acc, waiting: false }), { kind: "account", account: own, site: null, waiting: false }, "not paid itself, even with an old account");
  assert.deepEqual(payee(own, { ...pune, getsPaid: true, approved: acc, waiting: true }), { kind: "account", account: acc, site: "pune", waiting: true });
  const hold = payee(own, { ...pune, getsPaid: true, approved: null, waiting: true }); assert.ok(hold.kind === "hold"); assert.match(holdText(hold), /hasn't been approved/); assert.match(holdText({ ...hold, waiting: false }), /none has been entered/);
});
test("an invoice is held without an account, and looked at when it goes somewhere unusual", () => {
  const base = { invoice: { supplierId: "s", currency: "INR", invoiceDate: new Date("2027-01-01"), subtotal: 10, taxAmount: 0, totalAmount: 10, lines: [{ poLineId: "l", description: "x", quantity: 1, unitPrice: 10, lineTotal: 10 }] }, po: { supplierId: "s", currency: "INR", status: "SENT", lines: [{ id: "l", description: "x", quantity: 1, unitPrice: 10, receivedQty: 1 }] }, invoicedElsewhere: {}, similarInvoices: [], tolerances: { pricePct: 0, qtyPct: 0 }, supplierStatus: "ACTIVE", now: new Date("2027-01-02") };
  assert.equal(threeWayMatch(base).issues.length, 0);
  const held = threeWayMatch({ ...base, payTo: { hold: "No account." } }); assert.equal(held.status, "EXCEPTION"); assert.equal(routeFor(held.issues, "SUPPLIER"), "person", "it's ours to fix, never returned to them");
  const odd = threeWayMatch({ ...base, payTo: { unusual: "From elsewhere." } }); assert.equal(odd.status, "MATCHED"); assert.ok(odd.issues.some(i => i.review));
});
test("a site can be there only to be paid", () => {
  const s = (name: string, x = {}) => ({ name, active: true, takesOrders: true, shipsGoods: false, getsPaid: false, ...x });
  assert.equal(setProblem([s("A"), s("Office", { takesOrders: false, getsPaid: true })]), null); assert.match(setProblem([s("A"), s("B", { takesOrders: false })])!, /what B is for/);
});
