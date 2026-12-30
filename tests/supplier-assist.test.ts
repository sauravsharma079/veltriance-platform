import { test } from "node:test";
import assert from "node:assert/strict";
import { supplierIntent, suppliersIn } from "@/lib/assistant";
import { EMPTY_SUPPLIER, hearSupplier, mergeSupplier, nextSteps } from "@/lib/supplier-draft";

const COUNTRIES = ["India", "Germany", "Other"], CATS = ["IT Hardware", "Facilities"];
const read = (t: string) => mergeSupplier(EMPTY_SUPPLIER, hearSupplier(t, COUNTRIES, CATS), t, COUNTRIES, CATS);

test("reads a supplier without AI, from a sentence or a signature", () => {
  const a = read("Please add Nova Systems from India for IT hardware, ravi@nova.example, +91 98765 43210, because our old supplier closed");
  assert.deepEqual([a.name, a.country, a.category, a.contactEmail, a.contactPhone, a.businessJustification], ["Nova Systems", "India", "IT Hardware", "ravi@nova.example", "+91 98765 43210", "our old supplier closed"]);
  const b = read("Company: Bright Facilities GmbH\nContact: Lena Vogel\nCity: Berlin\nwww.bright.de");
  assert.deepEqual([b.name, b.contactName, b.city, b.website, b.contactEmail], ["Bright Facilities GmbH", "Lena Vogel", "Berlin", "www.bright.de", ""]);
});
test("contact details nobody wrote are never filled in", () => {
  const d = mergeSupplier(EMPTY_SUPPLIER, { name: "Nova", contactEmail: "sales@nova.com", contactPhone: "+91 11111 11111", website: "nova.com", category: "Rockets", country: "france" }, "add Nova", COUNTRIES, CATS);
  assert.deepEqual([d.name, d.contactEmail, d.contactPhone, d.website, d.category, d.country], ["Nova", "", "", "", "", "Other"]);
  assert.equal(mergeSupplier({ ...EMPTY_SUPPLIER, name: "Nova", city: "Pune" }, { name: null, city: "" }, "x", COUNTRIES, CATS).city, "Pune", "what's filled in stays");
});
test("next steps follow the workspace's own rules", () => {
  const s = (o: object) => nextSteps({ name: "Nova", email: "a@nova.example", buyer: false, onboarding: true, start: "sends-itself", reminds: true, ...o }).map(x => x.title);
  assert.equal(s({})[0], "Nova is emailed an onboarding link"); assert.equal(s({ start: "waits-for-ok" })[0], "Procurement sends them an onboarding link");
  assert.equal(s({ email: "" })[0], "Procurement gets their email address"); assert.deepEqual(s({ onboarding: false }), ["Procurement approves them"]); assert.equal(s({ buyer: true }).at(-1), "You approve them");
});
test("questions about suppliers are told apart from everything else", () => {
  const want: Record<string, string | null> = { "What does Nova still need to send?": "needs", "What do they still need to send?": "needs", "why is Nova high risk": "risk", "Which suppliers aren't approved yet?": "waiting", "Add a new supplier": "add", "onboard Nova Systems": "add", "how do I add a document?": "document", "show me the supplier Nova": "find",
    "I need 10 laptops": null, "Where are my requests?": null, "What's waiting for me?": null, "Who approves what I buy?": null, "buy a risk assessment": null };
  for (const [q, k] of Object.entries(want)) assert.equal(supplierIntent(q), k, q);
});
test("a name that fits several suppliers is asked about, never guessed", () => {
  const all = [{ name: "Nova Systems Pvt Ltd", code: "SUP-00001" }, { name: "Nova Foods", code: "SUP-00002" }, { name: "Nova", code: "SUP-00003" }, { name: "Tata Steel", code: null }];
  const n = (t: string) => suppliersIn(t, all).map(s => s.name);
  assert.deepEqual(n("what does Nova Systems still need"), ["Nova Systems Pvt Ltd"]); assert.deepEqual(n("is sup-00002 risky"), ["Nova Foods"]);
  assert.deepEqual(suppliersIn("what does nova need", all.filter(s => s.name !== "Nova")).length, 2); assert.deepEqual(n("what do they need"), []); assert.deepEqual(n("tata status"), ["Tata Steel"]);
});
