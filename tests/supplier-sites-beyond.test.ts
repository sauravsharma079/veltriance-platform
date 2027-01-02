import { test } from "node:test";
import assert from "node:assert/strict";
import { guideFor } from "@/lib/assistant/guide";
import { topicIn, understand } from "@/lib/assistant/understand";
import { notNow, siteNamed, withCatalogSupplier } from "@/lib/catalog-sites";
import { buildSupplierPayload, fingerprint } from "@/lib/erp/sync";
import { asRequest, emptyDraft, putLine, reopen } from "@/lib/intake/draft";
import { ALL_MODULES } from "@/lib/license-catalog";

// Sites outside the supplier's own page: what the ERP is told, what comes from a catalog, and what the assistant says.

const account = (x = {}) => ({ id: "b1", status: "APPROVED", country: "India", holder: "Nova Pune", bankName: "HDFC Bank", number: "50200011112222", routing: "HDFC0001234", swift: null, ...x });
const site = (x = {}) => ({ id: "s2", name: "Pune plant", code: "PUN", isMain: false, active: true, takesOrders: true, shipsGoods: true, getsPaid: false, city: "Pune", country: "India", paymentTerms: null, currency: null, taxId: null, bankAccounts: [], ...x });
const nova = (sites: unknown[] = [], x = {}) => ({ id: "n1", name: "Nova", code: "SUP-1", status: "ACTIVE", city: "Mumbai", country: "India", paymentTerms: "Net 30", currency: "INR", bankName: "State Bank", bankAccountNumber: "11112222", bankRoutingNumber: "SBIN0001234", sites, ...x }) as unknown as Parameters<typeof buildSupplierPayload>[0];

test("the ERP is told where each site's money goes, and never an account nobody approved", () => {
  const of = (s: unknown) => buildSupplierPayload(nova([s])).sites[0];
  assert.deepEqual([of(site()).payTo, of(site()).bank], ["SUPPLIER_ACCOUNT", null]);
  const own = of(site({ getsPaid: true, bankAccounts: [account({ id: "b0", status: "WAITING", number: "999" }), account()] })); assert.equal(own.payTo, "OWN_ACCOUNT"); assert.equal(own.bank!.accountNumber, "50200011112222");
  const held = of(site({ getsPaid: true, bankAccounts: [account({ status: "WAITING" })] })); assert.deepEqual([held.payTo, held.bank], ["ON_HOLD", null]);
  // Not paid itself any more, so what was approved once doesn't count.
  assert.deepEqual([of(site({ bankAccounts: [account()] })).payTo, of(site({ bankAccounts: [account()] })).bank], ["SUPPLIER_ACCOUNT", null]);
});
test("an account given while a supplier was in review isn't sent if they were then turned down or blocked", () => {
  const sent = (x: object) => buildSupplierPayload(nova([], x)).bank.accountNumber;
  for (const status of ["INACTIVE", "BLOCKED", "PENDING_APPROVAL"]) assert.equal(sent({ status, approvedAt: null, onboardingStage: "VALIDATION" }), null);
  // Approved once and then stopped, there can still be something to pay.
  for (const x of [{ status: "ACTIVE", approvedAt: null, onboardingStage: null }, { status: "INACTIVE", approvedAt: new Date(), onboardingStage: "ACTIVE" }, { status: "BLOCKED", approvedAt: new Date() }]) assert.equal(sent(x), "11112222");
});
test("a site says what applies to it, and the main one is where the supplier is", () => {
  const p = buildSupplierPayload(nova([site({ currency: "USD" }), site({ id: "s1", name: "Main site", isMain: true, city: null, country: null })]));
  assert.deepEqual(p.sites.map(s => [s.name, s.main, s.address.city, s.paymentTerms, s.currency]), [["Main site", true, "Mumbai", "Net 30", "INR"], ["Pune plant", false, "Pune", "Net 30", "USD"]]);
  assert.deepEqual(buildSupplierPayload(nova()).sites, []);
});
test("a change is noticed, and nothing else is", () => {
  const a = site({ getsPaid: true, bankAccounts: [account()] }), b = site({ id: "s1", name: "Main site", isMain: true }), was = fingerprint(nova([a, b]));
  assert.equal(fingerprint(nova([b, a], { erpSyncedAt: new Date(), updatedAt: new Date(), riskScore: 9 })), was);
  for (const now of [nova([b, { ...a, active: false }]), nova([b]), nova([b, { ...a, bankAccounts: [account({ number: "603" })] }]), nova([a, b], { status: "BLOCKED" }), nova([a, b], { bankAccountNumber: "3" })]) assert.notEqual(fingerprint(now), was);
  assert.equal(fingerprint(nova([b, { ...a, bankAccounts: [account(), account({ id: "b9", status: "WAITING", number: "603" })] }])), was);
});

test("something from a stopped site or supplier isn't offered", () => {
  const s = { name: "Nova", status: "ACTIVE" }, at = { name: "Pune plant", active: true, takesOrders: true };
  assert.equal(notNow({ supplier: s, site: at }), null); assert.equal(notNow({ supplier: null, site: null }), null); assert.equal(notNow({ supplier: { ...s, status: "PENDING_APPROVAL" }, site: null }), null);
  assert.match(notNow({ supplier: s, site: { ...at, active: false } })!, /^Pune plant isn't ordered from/); assert.match(notNow({ supplier: s, site: { ...at, takesOrders: false } })!, /doesn't take orders/); assert.match(notNow({ supplier: { ...s, status: "BLOCKED" }, site: at })!, /^Nova/);
});
test("a site in an uploaded list is found by name or code, never by a guess", () => {
  const all = [{ name: "Pune plant", code: "PUN" }, { name: "Chennai", code: "X1" }, { name: "Goa", code: "X1" }];
  assert.equal(siteNamed(" pune  PLANT ", all)?.name, "Pune plant"); assert.equal(siteNamed("pun", all)?.name, "Pune plant"); assert.equal(siteNamed("x1", all), null); assert.equal(siteNamed("Pune", all), null);
});
test("what's picked from a catalog keeps its site until it's someone else's", () => {
  const l = { description: "Gloves", quantity: 2, unit: "EA", unitPrice: 50, service: false, fixed: false, sku: "G1", supplierId: "n1", supplierName: "Nova", supplierEmail: null, siteId: "s2" }, d = { ...emptyDraft("INR"), lines: [l] };
  const sent = (x: typeof d) => (asRequest(x as never).lineItems[0] as { siteId?: string }).siteId;
  assert.equal(sent(d), "s2"); assert.equal(sent(putLine(d as never, 0, { ...l, quantity: 5 }) as never), "s2");
  assert.equal(sent(putLine(d as never, 0, { ...l, unitPrice: 60 }) as never), undefined); assert.equal(sent(reopen(d as never, "lineSupplier:0") as never), undefined); assert.equal(sent(reopen(d as never, "supplier") as never), undefined);
});

const WHO = (role: string) => ({ role, modules: ALL_MODULES });
test("questions about sites and where they're paid are told apart", () => {
  const want: Record<string, [string | null, string | null]> = {
    "Which sites does Nova have?": ["suppliers", "sites"], "how many branches do they have": ["suppliers", "sites"], "Nova's sites": ["suppliers", "sites"], "what have we spent with Nova by site": ["spending", "sites"], "spend by site": ["spending", "sites"],
    "Which account is Nova paid into?": ["suppliers", "account"], "Where are they paid?": ["suppliers", "account"], "where is Pune plant paid": ["suppliers", "account"], "what's Nova's bank account": ["suppliers", "account"], "which site accounts are waiting for approval": ["suppliers", "account"],
    "which account codes do we have": ["codes", null], "orders from Nova": ["orders", null], "do we have to pay Nova": ["invoices", null], "requests for on-site training": ["requests", null], "what do we have to pay": ["invoices", null], "where can I pay": ["invoices", null], "who changed Nova's bank account": ["activity", "account"],
  };
  for (const [q, [area, topic]] of Object.entries(want)) assert.deepEqual([understand(q).area, topicIn(q)], [area, topic], q);
  assert.deepEqual(understand("I need a site survey for 3 buildings").act, "buy");
});
test("\"this\" on an invoice or an order stays that invoice or order", () => {
  const inv = { kind: "invoice" as const, id: "i1" }, po = { kind: "order" as const, id: "o1" }, sup = { kind: "supplier" as const, id: "n1" };
  assert.deepEqual(understand("which account is this paid into?", { page: inv }).record, inv); assert.deepEqual(understand("which site is it from?", { page: inv }).record, inv); assert.deepEqual(understand("which site does this go to?", { page: po }).record, po);
  assert.deepEqual(understand("which sites do they have?", { page: sup }).record, sup); assert.equal(understand("which sites does Corelink have?", { page: sup }).record, undefined);
  assert.deepEqual([understand("what have we spent with them by site?", { page: sup }).area, understand("what have we spent with them by site?", { page: sup }).record], ["spending", sup]);
});
test("how-tos about sites don't take over the ones about suppliers", () => {
  const g = (q: string, role = "ADMIN") => guideFor("suppliers", q, WHO(role))?.q;
  assert.equal(g("how do I add another site for Nova"), "How do I add a site to a supplier?"); assert.equal(g("how do I register a new branch"), "How do I add a site to a supplier?"); assert.equal(g("how do I add a new supplier"), "How do I add a supplier?");
  assert.equal(g("how can I stop using a site"), "How do I stop ordering from one site?"); assert.equal(g("how do I stop using a supplier"), "How do I approve or block a supplier?");
  assert.equal(g("how do I approve a bank account for a site"), "How do I approve a site's bank account?"); assert.equal(g("how do I approve a supplier"), "How do I approve or block a supplier?");
  assert.equal(g("how do I change a supplier's bank details"), "How do I change a supplier's bank account?"); assert.equal(g("how do I change the account a site is paid into"), "How do I give a site its own bank account?");
  assert.equal(g("how do I edit a supplier's website"), undefined); assert.equal(g("how do I order from a supplier"), undefined); assert.equal(g("how do I add a site", "REQUESTOR"), undefined);
});

test("an item with no supplier of its own comes from its catalog's supplier", () => {
  const nova = { supplierId: "n", supplier: { name: "Nova" } }, none = { supplierId: null, supplier: null };
  assert.deepEqual(withCatalogSupplier(none, nova), nova); assert.deepEqual(withCatalogSupplier(nova, { supplierId: "x", supplier: { name: "Other" } }), nova); assert.deepEqual(withCatalogSupplier(none, none), none);
});
