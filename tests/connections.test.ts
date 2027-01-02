import assert from "node:assert/strict";
import { test } from "node:test";
import { chatBody, say } from "../lib/integrations/chat";
import { INTEGRATION_CATALOG, defOf } from "../lib/integrations-catalog";
import { isElsewhere, settle, shown, webhookProblem } from "../lib/integrations/config";
import { CONNECTORS, ConnectorError, netsuiteAuth, saidWhy, takes, tallyProblem, tallyXml, type Io } from "../lib/integrations/connectors";
import { amounts, countryCode, printOf, type InvoiceRecord, type OrderRecord, type SupplierRecord } from "../lib/integrations/records";
import { seal, unseal, type Config } from "../lib/integrations/vault";
import { sendsText, stateOf } from "../lib/integrations/words";

const nova: SupplierRecord = { kind: "SUPPLIER", id: "s1", number: "V-100001", name: "Nova & Sons", legalName: "Nova Ltd", taxId: "29ABCDE1234F1Z5", email: "o@nova.example", phone: "123", contact: "Ann Lee", website: "https://nova.example", address: { line1: "1 High St", line2: null, city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" }, paymentTerms: "Net 30", currency: "USD", category: "IT", active: true };
const order: OrderRecord = { kind: "ORDER", id: "o1", number: "PO-100001", date: "2027-01-02", expected: "2027-01-20", currency: "USD", tax: 10, total: 110, title: "Laptops", supplier: nova, lines: [{ description: "Laptop", quantity: 2, unit: "each", price: 50, total: 100 }] };
const bill: InvoiceRecord = { kind: "INVOICE", id: "i1", number: "N-7", ours: "INV-100001", date: "2027-01-05", due: "2027-02-04", currency: "USD", tax: 10, total: 110, order: "PO-100001", supplier: nova, lines: order.lines };

type Seen = { method: string; url: string; headers: Record<string, string>; body: string };
/** A pretend system: answers the first rule whose text is in "METHOD address". */
function pretend(rules: [string, number, unknown, string?][]) {
  const seen: Seen[] = [], kept: Config[] = [];
  const io: Io = { now: () => 1_800_000_000_000, keep: async c => { kept.push(c); }, send: async (url, o) => {
    seen.push({ method: o.method, url, headers: o.headers ?? {}, body: o.body ?? "" });
    const r = rules.find(([m]) => `${o.method} ${url}`.includes(m));
    if (!r) throw new Error(`Nobody answers ${o.method} ${url}`);
    return { status: r[1], text: typeof r[2] === "string" ? r[2] : JSON.stringify(r[2]), ...(r[3] && { location: r[3] }) };
  } };
  return { io, seen, kept, last: () => JSON.parse(seen[seen.length - 1].body) };
}
const known = (id: string | null = null, supplier: string | null = "77") => ({ id, supplier, once: "once-1" });
const TOKEN = { access_token: "tok", expires_in: 3600 };

test("every system listed has something behind it", () => {
  for (const d of INTEGRATION_CATALOG) {
    assert.ok(d.need && d.fields.length && d.sends.length, d.key);
    assert.equal(d.key in CONNECTORS, d.via === "direct" || d.via === "gateway", d.key);
  }
  assert.equal(sendsText(defOf("netsuite")!), "Suppliers, orders and approved invoices");
  assert.equal(sendsText(defOf("slack")!), "Posts news in a channel");
});

test("details are sealed, and open only with the right key", () => {
  const was = { a: process.env.CREDENTIALS_KEY, b: process.env.SUPABASE_SERVICE_ROLE_KEY };
  try {
    delete process.env.CREDENTIALS_KEY; process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    const s = seal({ password: "hunter2" }), t = seal({ password: "hunter2" });
    assert.ok(!JSON.stringify(s).includes("hunter2")); assert.notDeepEqual(s, t);
    assert.deepEqual(unseal(s), { password: "hunter2" });
    process.env.CREDENTIALS_KEY = "new"; // set later on, it mustn't lock out what was there
    assert.deepEqual(unseal(s), { password: "hunter2" });
    process.env.SUPABASE_SERVICE_ROLE_KEY = "other";
    assert.equal(unseal(s), null);
    const body = (s as { sealed: string }).sealed;
    assert.equal(unseal({ sealed: `${body.slice(0, -4)}AAAA` }), null);
    assert.deepEqual(unseal({ apiUrl: "https://x", port: 1 }), { apiUrl: "https://x" }); // from before they were sealed
  } finally { for (const [k, v] of [["CREDENTIALS_KEY", was.a], ["SUPABASE_SERVICE_ROLE_KEY", was.b]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

test("a saved password stays, unless the address or account changes", () => {
  const d = defOf("coupa")!, saved = { baseUrl: "https://a.coupahost.com", clientId: "c", clientSecret: "s" };
  assert.deepEqual(settle(d, { baseUrl: "https://a.coupahost.com", clientId: "c", sendOrders: "yes" }, saved), { config: { baseUrl: "https://a.coupahost.com", clientId: "c", clientSecret: "s", sendOrders: "yes" } });
  assert.match((settle(d, { baseUrl: "https://evil.example", clientId: "c" }, saved) as { error: string }).error, /client secret again/);
  assert.match((settle(d, { baseUrl: "http://a.coupahost.com", clientId: "c", clientSecret: "s" }, null) as { error: string }).error, /https/);
  assert.match((settle(d, { baseUrl: "coupa", clientId: "c", clientSecret: "s" }, null) as { error: string }).error, /full web address/);
  assert.match((settle(d, {}, null) as { error: string }).error, /Fill in Your Coupa address, Client ID, Client secret/);
  assert.match((settle(d, { ...saved, sendOrders: "maybe" }, null) as { error: string }).error, /Choose one/);
  assert.ok(!("other" in (settle(d, { ...saved, other: "x" }, null) as { config: Config }).config));
  assert.deepEqual(shown(d, saved), { values: { baseUrl: saved.baseUrl, clientId: "c" }, secrets: ["clientSecret"] });
  assert.equal(isElsewhere("netsuite", { accountId: "2" }, { accountId: "1" }), true);
  assert.equal(isElsewhere("netsuite", { accountId: "1", expenseAccountId: "9" }, { accountId: "1" }), false);
});

test("a channel's address is really that channel's", () => {
  assert.equal(webhookProblem("slack", "https://hooks.slack.com/services/T/B/x"), null);
  assert.equal(webhookProblem("teams", "https://prod-1.westus.logic.azure.com:443/workflows/x"), null);
  for (const u of ["https://hooks.slack.com.evil.example/x", "http://hooks.slack.com/x", "nothing"]) assert.ok(webhookProblem("slack", u), u);
  for (const u of ["https://logic.azure.com.evil.example/x", "https://evil.example/logic.azure.com"]) assert.ok(webhookProblem("teams", u), u);
});

test("news can't mention everyone or hide a link", async () => {
  const n = { title: "A request needs approval", text: '"<!channel> [pay](https://evil.example)" from Kim', path: "/x", button: "Open" };
  const slack = JSON.stringify(chatBody("slack", n, "https://app/x")), teams = JSON.stringify(chatBody("teams", n, "https://app/x"));
  assert.ok(!slack.includes("<!channel>") && slack.includes("&lt;!channel&gt;")); assert.ok(teams.includes("\\\\[pay\\\\]")); assert.ok(teams.includes("AdaptiveCard"));
  const p = pretend([["POST", 404, "no_service"]]);
  await assert.rejects(say("slack", { webhookUrl: "https://hooks.slack.com/services/x" }, n, "https://app/x", p.io.send), /Make a new one/);
});

test("amounts add up to the total, whatever the lines say", () => {
  assert.deepEqual(amounts(order), [{ text: "2 × Laptop", amount: 100 }, { text: "Tax", amount: 10 }]);
  const odd = amounts({ ...order, total: 109.99 });
  assert.equal(Math.round(odd.reduce((n, l) => n + l.amount, 0) * 100), 10999);
  assert.equal(countryCode("India"), "IN"); assert.equal(countryCode("usa"), "US"); assert.equal(countryCode("Atlantis"), null); assert.equal(countryCode(null), null);
  assert.equal(printOf(order), printOf({ ...order, supplier: { ...nova, phone: "9" } })); assert.notEqual(printOf(order), printOf({ ...order, total: 1 }));
});

test("Coupa: suppliers are found before they're made, and orders only go when asked", async () => {
  const c = { baseUrl: "https://a.coupahost.com/", clientId: "c1", clientSecret: "s" };
  assert.equal(takes("coupa", "ORDER", c), false); assert.equal(takes("coupa", "ORDER", { ...c, sendOrders: "yes" }), true); assert.equal(takes("coupa", "INVOICE", c), false);
  let p = pretend([["oauth2/token", 200, TOKEN], ["GET ", 404, ""], ["POST ", 201, { id: 5 }]]);
  assert.equal(await CONNECTORS.coupa.send(c, nova, known(null, null), p.io), "5");
  assert.equal(p.seen.at(-1)!.url, "https://a.coupahost.com/api/suppliers"); assert.equal(p.last()["primary-address"].country.code, "IN"); assert.equal(p.last()["primary-contact"]["name-family"], "Lee");
  p = pretend([["oauth2/token", 200, TOKEN], ["number=V-100001", 200, [{ id: 8 }]], ["PUT ", 200, { id: 8 }]]);
  assert.equal(await CONNECTORS.coupa.send({ ...c, clientId: "c2" }, nova, known(null, null), p.io), "8"); assert.equal(p.seen.at(-1)!.method, "PUT");
  p = pretend([["oauth2/token", 200, TOKEN], ["GET ", 200, []], ["POST ", 201, { id: 9 }]]);
  await CONNECTORS.coupa.send({ ...c, clientId: "c3", sendOrders: "yes" }, order, known(), p.io);
  assert.equal(p.last()["order-lines"][0].quantity, 2); assert.equal(p.last().supplier.id, "77");
  p = pretend([["oauth2/token", 401, { error_description: "Client is not authorised" }]]);
  await assert.rejects(CONNECTORS.coupa.test({ ...c, clientId: "c4" }, p.io), (e: Error) => e instanceof ConnectorError && /refused the sign-in details. It said: Client is not authorised/.test(e.message));
});

test("NetSuite: signed as they ask, and saved under our own number", async () => {
  const c = { accountId: "123456_SB1", consumerKey: "ck", consumerSecret: "cs", tokenId: "t", tokenSecret: "ts", expenseAccountId: "58" };
  const head = netsuiteAuth(c, "GET", "https://x.example/a?limit=1", "nonce", 1_700_000_000);
  assert.match(head, /^OAuth realm="123456_SB1"/); assert.match(head, /oauth_signature_method="HMAC-SHA256"/); assert.equal(head, netsuiteAuth(c, "GET", "https://x.example/a?limit=1", "nonce", 1_700_000_000)); assert.notEqual(head, netsuiteAuth(c, "GET", "https://x.example/a?limit=2", "nonce", 1_700_000_000));
  let p = pretend([["PUT ", 204, "", "https://123456-sb1.suitetalk.api.netsuite.com/services/rest/record/v1/vendor/42"]]);
  assert.equal(await CONNECTORS.netsuite.send(c, nova, known(null, null), p.io), "42"); assert.match(p.seen[0].url, /^https:\/\/123456-sb1\.suitetalk.*\/vendor\/eid:V-100001$/);
  p = pretend([["PUT ", 204, "", "https://h/vendorBill/43"]]);
  assert.equal(await CONNECTORS.netsuite.send(c, bill, known(), p.io), "43"); assert.match(p.seen[0].url, /vendorBill\/eid:INV-100001\?replace=expense$/);
  assert.equal(p.last().expense.items.reduce((n: number, l: { amount: number }) => n + l.amount, 0), 110); assert.deepEqual(p.last().entity, { id: "77" });
  await assert.rejects(CONNECTORS.netsuite.test({ ...c, accountId: "evil.example/" }, p.io), /isn't a NetSuite account ID/);
  p = pretend([["PUT ", 400, { "o:errorDetails": [{ detail: "Please enter a value for Subsidiary." }] }]]);
  await assert.rejects(CONNECTORS.netsuite.send(c, nova, known(), p.io), /It said: Please enter a value for Subsidiary\./);
  assert.equal(takes("netsuite", "INVOICE", { ...c, expenseAccountId: "" }), false);
});

test("QuickBooks: the newest refresh token is kept, and a change names the version", async () => {
  const c: Config = { realmId: "99", clientId: "c", clientSecret: "s", refreshToken: "old", expenseAccountId: "7" };
  let p = pretend([["tokens/bearer", 200, { ...TOKEN, refresh_token: "new" }], ["GET ", 200, { QueryResponse: {} }], ["POST ", 200, { Vendor: { Id: "12" } }]]);
  assert.equal(await CONNECTORS.quickbooks.send(c, nova, known(null, null), p.io), "12");
  assert.equal(p.kept[0].refreshToken, "new"); assert.equal(c.refreshToken, "new"); assert.equal(p.last().DisplayName, "Nova & Sons"); assert.match(p.seen.at(-1)!.url, /requestid=once-1/);
  p = pretend([["/bill/", 200, { Bill: { Id: "3", SyncToken: "4" } }], ["POST ", 200, { Bill: { Id: "3" } }]]);
  assert.equal(await CONNECTORS.quickbooks.send(c, bill, known("3"), p.io), "3"); assert.equal(p.last().SyncToken, "4"); assert.equal(p.last().Line.length, 2); assert.equal(p.last().DocNumber, "N-7"); assert.ok(!p.seen.some(x => x.url.includes("tokens")));
  p = pretend([["tokens/bearer", 400, { error: "invalid_grant" }]]);
  await assert.rejects(CONNECTORS.quickbooks.test({ ...c, accessToken: "", accessUntil: "0" }, p.io), /refresh token may have run out/);
  assert.equal(takes("quickbooks", "ORDER", c), false); assert.equal(takes("quickbooks", "ORDER", { ...c, payablesAccountId: "1" }), true);
});

test("Xero: bills are drafts until there's an account code", async () => {
  const c = { clientId: "x1", clientSecret: "s" };
  let p = pretend([["connect/token", 200, TOKEN], ["GET ", 200, { Contacts: [] }], ["POST ", 200, { Contacts: [{ ContactID: "k" }] }]]);
  assert.equal(await CONNECTORS.xero.send(c, nova, known(null, null), p.io), "k"); assert.equal(p.last().Contacts[0].ContactNumber, "V-100001");
  p = pretend([["connect/token", 200, TOKEN], ["POST ", 200, { Invoices: [{ InvoiceID: "b" }] }]]);
  assert.equal(await CONNECTORS.xero.send(c, bill, known(), p.io), "b"); assert.equal(p.last().Invoices[0].Status, "DRAFT"); assert.equal(p.last().Invoices[0].Type, "ACCPAY"); assert.equal(p.seen.at(-1)!.headers["Idempotency-Key"], "once-1");
  await CONNECTORS.xero.send({ ...c, expenseAccount: "429" }, bill, known(), p.io); assert.equal(p.last().Invoices[0].Status, "AUTHORISED"); assert.equal(p.last().Invoices[0].LineItems[0].AccountCode, "429");
});

test("Tally: vouchers balance, and an error inside an OK is still an error", async () => {
  const c = { gatewayUrl: "https://tally.example", companyName: "Acme & Co", purchaseLedger: "Purchases", taxLedger: "GST" };
  const x = tallyXml(c, bill), sums = [...x.matchAll(/<ALLLEDGERENTRIES\.LIST>.*?<AMOUNT>(-?[\d.]+)/g)].map(m => Number(m[1]));
  assert.deepEqual(sums, [110, -100, -10]); assert.ok(x.includes("Acme &amp; Co") && x.includes("Nova &amp; Sons") && x.includes("20270105")); assert.ok(tallyXml(c, nova).includes("<PARTYGSTIN>29ABCDE1234F1Z5"));
  assert.equal(tallyProblem("<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS></RESPONSE>"), null);
  assert.equal(tallyProblem("<RESPONSE><LINEERROR>Ledger &apos;Purchases&apos; does not exist!</LINEERROR><CREATED>0</CREATED></RESPONSE>"), "Ledger 'Purchases' does not exist!");
  assert.ok(tallyProblem("<html>Sign in</html>")); assert.ok(tallyProblem("<RESPONSE><CREATED>0</CREATED></RESPONSE>"));
  const p = pretend([["POST", 200, "<RESPONSE><LINEERROR>Ledger 'GST' does not exist</LINEERROR><CREATED>0</CREATED></RESPONSE>"]]);
  await assert.rejects(CONNECTORS.tally.send(c, bill, known(), p.io), /Tally didn't accept the invoice: Ledger 'GST' does not exist\./);
});

test("an address on the customer's side gets plain JSON, with whichever sign-in it asks for", async () => {
  const c = { suppliersUrl: "https://hub.example/s", ordersUrl: "https://hub.example/o", apiKey: "k", tokenUrl: "https://hub.example/token", clientId: "g1", clientSecret: "s" };
  assert.equal(takes("sap_ariba", "ORDER", c), true); assert.equal(takes("sap_ariba", "INVOICE", c), false);
  const p = pretend([["/token", 200, TOKEN], ["POST https://hub.example/o", 202, { id: "A1" }]]);
  assert.equal(await CONNECTORS.sap_ariba.send(c, order, known(), p.io), "A1");
  const b = p.last(); assert.equal(b.type, "ORDER"); assert.equal(b.externalId, "o1"); assert.equal(b.supplier.theirId, "77"); assert.equal(p.seen.at(-1)!.headers.apiKey, "k"); assert.equal(p.seen.at(-1)!.headers.Authorization, "Bearer tok");
  assert.ok(!/bank|account/i.test(p.seen.at(-1)!.body));
  const q = pretend([["/s", 405, ""]]); assert.match(await CONNECTORS.ivalua.test({ suppliersUrl: "https://hub.example/s" }, q.io), /answered/);
  await assert.rejects(CONNECTORS.gep.test({ suppliersUrl: "https://hub.example/x" }, pretend([["/x", 404, ""]]).io), /nothing at that address/);
});

test("their reason is shown only when a person could read it", () => {
  assert.equal(saidWhy('{"Fault":{"Error":[{"Message":"Duplicate Name","Detail":"The name supplied already exists."}]}}'), "The name supplied already exists.");
  assert.equal(saidWhy('{"error":"invalid_client"}'), ""); assert.equal(saidWhy("<html>"), "");
  assert.equal(stateOf({ status: "CONNECTED", lastError: "x" }).label, "Needs a look"); assert.equal(stateOf(null).state, "off");
});
