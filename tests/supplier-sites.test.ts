import { test } from "node:test";
import assert from "node:assert/strict";
import { greeting, orderDetails, siteProblem, suggestSite, withSite, type Site } from "@/lib/supplier-sites";
import { setProblem } from "@/lib/supplier-sites-server";
import { checkRows, tally } from "@/lib/supplier-upload";

const site = (id: string, x: Partial<Site> = {}): Site => ({ id, name: id, isMain: false, takesOrders: true, active: true, city: null, state: null, postalCode: null, country: null, ...x });
const main = site("main", { isMain: true, city: "Mumbai", state: "Maharashtra", postalCode: "400001", country: "India" }), pune = site("pune", { city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" }), chennai = site("chennai", { city: "Chennai", state: "TN", postalCode: "600001", country: "India" });
const all = [main, pune, chennai], pick = (o: Parameters<typeof suggestSite>[1], from = all) => suggestSite(from, o)?.site.id ?? null;

test("the nearest site is suggested from the delivery address", () => {
  assert.equal(pick({ deliverTo: "Plot 4, Chennai 600040" }), "chennai");
  assert.equal(pick({ deliverTo: "Warehouse 2, 411001" }), "pune");
  assert.equal(pick({ deliverTo: "Nashik, Maharashtra" }), "main", "two in the state: the main one");
  assert.equal(pick({ deliverTo: "Nashik, Maharashtra", past: [{ siteId: "pune", to: "elsewhere" }] }), "pune", "two in the state: the one used last");
  assert.equal(pick({ deliverTo: "Salem, TN" }), "chennai"); assert.equal(pick({ deliverTo: "salem, tn" }), "main", "a short code only counts in capitals");
  assert.equal(pick({ deliverTo: "Punetown" }), "main", "part of a word isn't a match");
});
test("what people chose for an address before comes first, and only sites that take orders count", () => {
  assert.equal(pick({ deliverTo: "Chennai office", past: [{ siteId: "pune", to: "CHENNAI  office" }] }), "pune");
  assert.equal(pick({ past: [{ siteId: "chennai", to: null }, { siteId: "pune", to: null }] }), "chennai");
  assert.equal(pick({ deliverTo: "Chennai" }, [main, pune, { ...chennai, active: false }]), "main");
  assert.equal(pick({ past: [{ siteId: "chennai", to: null }] }, [main, pune, { ...chennai, takesOrders: false }]), "main");
  assert.equal(pick({ deliverTo: "Mumbai" }, [{ ...main, takesOrders: false }, pune]), "pune", "the only one that takes orders");
  assert.equal(pick({}, []), null); assert.equal(pick({}, [{ ...pune, active: false }]), null);
});
test("an order takes the site's details, and the supplier's for anything it doesn't say", () => {
  const supplier = { contactName: "Asha", contactEmail: "head@nova.example", poTransmissionMethod: "CXML" as const, cxmlEndpoint: "https://nova.example/x", paymentTerms: "Net 30" }, blank = { contactName: null, contactEmail: null, poTransmissionMethod: null, cxmlEndpoint: null, paymentTerms: null };
  assert.deepEqual(orderDetails(supplier), { supplierEmail: "head@nova.example", routingMethod: "CXML", cxmlEndpoint: "https://nova.example/x", paymentTerms: "Net 30" });
  assert.deepEqual(orderDetails(supplier, blank), orderDetails(supplier));
  assert.deepEqual(orderDetails(supplier, { ...blank, contactEmail: "pune@nova.example", poTransmissionMethod: "EMAIL", paymentTerms: "Net 45" }), { supplierEmail: "pune@nova.example", routingMethod: "EMAIL", cxmlEndpoint: "https://nova.example/x", paymentTerms: "Net 45" });
  assert.equal(orderDetails({ ...supplier, poTransmissionMethod: null }).routingMethod, "EMAIL");
  assert.equal(greeting(supplier, { contactName: null, contactEmail: "pune@nova.example" }), "Supplier"); assert.equal(greeting(supplier, { contactName: null, contactEmail: null }), "Asha"); assert.equal(greeting(supplier, { contactName: "Ravi", contactEmail: null }), "Ravi"); assert.equal(greeting(null), "Supplier");
  assert.equal(withSite("Nova", { name: "Main site" }), "Nova"); assert.equal(withSite("Nova", { name: "Pune plant" }), "Nova, Pune plant"); assert.equal(withSite("Nova", null), "Nova");
});
test("a supplier can't be left with sites nobody can order from, or two with one name", () => {
  const s = (name: string, x = {}) => ({ name, active: true, takesOrders: true, shipsGoods: false, ...x });
  assert.equal(setProblem([]), null); assert.equal(setProblem([s("A"), s("B", { active: false })]), null);
  assert.match(setProblem([s("Pune"), s(" pune ")])!, /already a site/); assert.match(setProblem([s("A"), s("B", { takesOrders: false })])!, /what B is for/);
  assert.match(setProblem([s("A", { active: false }), s("B", { takesOrders: false, shipsGoods: true })])!, /has to take orders/);
  assert.equal(siteProblem(null), null); assert.match(siteProblem(s("A", { active: false }))!, /any more/); assert.match(siteProblem(s("A", { takesOrders: false }))!, /doesn't take orders/);
});
test("a list can hold several sites of one supplier", () => {
  const file = [{ id: "1", name: "Acme Ltd", code: "SUP-1", taxId: null, contactEmail: "a@acme.example", status: "ACTIVE", sites: [{ name: "Main site" }, { name: "Pune" }] }, { id: "2", name: "Shut Co", code: null, taxId: null, contactEmail: null, status: "BLOCKED", sites: [] }];
  const rows = [{ name: "Acme", site: "Chennai", email: "a@acme.example" }, { name: "ACME LIMITED", site: "pune" }, { name: "Acme", site: "CHENNAI" }, { name: "Acme" }, { name: "Nova", site: "Delhi", email: "d@nova.example" }, { name: "Nova", Branch: "Goa", email: "g@nova.example" }, { name: "Shut Co", site: "X" }, { name: "Acme", site: "Goa", email: "me@us.example" }];
  const run = (unchecked = false) => checkRows(rows.map((cells, i) => ({ line: i + 2, cells })), file, ["me@us.example"], unchecked), r = run();
  assert.deepEqual(r.map(x => x.result), ["site", "duplicate", "duplicate", "duplicate", "new", "site", "mistake", "mistake"]);
  assert.deepEqual([r[0].owner!.id, r[0].row!.siteOf, r[5].owner!.line, r[5].row!.siteOf], ["1", "Acme Ltd", 6, "Nova"]); assert.match(r[3].why!, /"site" column/); assert.match(r[6].why!, /blocked/);
  assert.equal(run(true)[0].result, "mistake", "another system can't add a site to an approved supplier"); assert.equal(run(true)[5].result, "site");
  assert.equal(tally([{}, {}, { siteOf: "A" }]), "2 suppliers and 1 site"); assert.equal(tally([{ siteOf: "A" }, { siteOf: "A" }]), "2 sites"); assert.equal(tally([{}]), "1 supplier");
});
