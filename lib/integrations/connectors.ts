import { createHmac, randomBytes } from "node:crypto";
import type { Answer } from "@/lib/erp/outbound";
import type { Config } from "@/lib/integrations/vault";
import { amounts, countryCode, type AnyRecord, type Entity, type InvoiceRecord, type OrderRecord, type SupplierRecord } from "@/lib/integrations/records";

// One small translator for each system: from our supplier, order or invoice to the request that system understands.
// Nothing here reads the database or opens a connection itself, so every request can be checked in a test.

export type Send = (url: string, o: { method: "GET" | "POST" | "PUT" | "PATCH"; headers?: Record<string, string>; body?: string; timeoutMs?: number }) => Promise<Answer>;
export type Io = { send: Send; /** Saves sign-in details the other system has just replaced. */ keep: (changed: Config) => Promise<void>; now: () => number };
/** What they call it. `supplier` is what they call the supplier it's from. `once` stays the same when one sending is tried again. */
type Known = { id: string | null; supplier: string | null; once: string };
export type Connector = {
  /** Signs in and looks, without changing anything. Returns what that showed. */
  test: (c: Config, io: Io) => Promise<string>;
  send: (c: Config, r: AnyRecord, known: Known, io: Io) => Promise<string | null>;
};
/** Something a person can act on. The other system's own words are included when they're readable. */
export class ConnectorError extends Error {}

const JSON_TYPE = { "Content-Type": "application/json", Accept: "application/json" };
const form = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
const base = (u: string) => u.trim().replace(/\/+$/, "");
/** Leaves out what isn't known, at every depth, so nothing already there is emptied. */
function tidy<T>(x: T): T {
  if (Array.isArray(x)) return x.map(tidy) as T;
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, tidy(v)]).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0))) as T;
}

/** The sentence in an error answer, wherever this kind of system puts it. */
export function saidWhy(text: string): string {
  let j: unknown; try { j = JSON.parse(text); } catch { return ""; }
  const found: string[] = [];
  const look = (x: unknown, key: string, depth: number): void => {
    if (found.length > 2 || depth > 6) return;
    if (typeof x === "string") { if (/^(message|detail|error_description|title|error)$|errors?\b/i.test(key) && x.length > 3 && x.length < 300 && !/[<>{}\\]/.test(x) && !/^(invalid_|unauthorized_)?[a-z_]+$/.test(x)) found.push(x.trim()); return; }
    if (Array.isArray(x)) return x.forEach(v => look(v, key, depth + 1));
    if (x && typeof x === "object") Object.entries(x).sort(([a], [b]) => Number(/detail/i.test(b)) - Number(/detail/i.test(a))).forEach(([k, v]) => look(v, /^(errors?)$/i.test(key) ? `error ${k}` : k, depth + 1));
  };
  look(j, "", 0);
  return found[0] ?? "";
}
function check(a: Answer, name: string, doing: string): Answer {
  if (a.status >= 200 && a.status < 300) return a;
  const why = saidWhy(a.text), said = why ? ` It said: ${why.replace(/[.\s]+$/, "")}.` : "";
  if (a.status === 401 || a.status === 403) throw new ConnectorError(`${name} refused the sign-in details or the permissions they have (${a.status}).${said}`);
  if (a.status === 429) throw new ConnectorError(`${name} is busy and asked us to slow down. It's tried again later.`);
  if (a.status >= 300 && a.status < 400) throw new ConnectorError(`${name} redirected us somewhere else (${a.status}). Check the address.`);
  if (a.status >= 500) throw new ConnectorError(`${name} reported a problem of its own (${a.status}). It's tried again later.`);
  throw new ConnectorError(`${name} didn't accept ${doing} (${a.status}).${said}`);
}
const read = (a: Answer, name: string): Record<string, unknown> => { try { const j = JSON.parse(a.text); return (Array.isArray(j) ? { list: j } : j) ?? {}; } catch { throw new ConnectorError(`${name} answered with something that isn't a record. Check the address.`); } };
const WHAT: Record<Entity, string> = { SUPPLIER: "the supplier", ORDER: "the order", INVOICE: "the invoice" };
const path = <T = unknown>(x: unknown, ...keys: (string | number)[]) => keys.reduce<unknown>((v, k) => (v as Record<string | number, unknown> | undefined)?.[k], x) as T | undefined;
const str = (v: unknown) => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

/** A token for the time it lasts. Kept in memory only, so a busy moment doesn't sign in for every record. */
const tokens = new Map<string, { token: string; until: number }>();
async function token(name: string, url: string, body: Record<string, string | undefined>, io: Io, headers: Record<string, string> = {}): Promise<string> {
  const id = createHmac("sha256", "token").update(JSON.stringify([url, body, headers])).digest("hex"), has = tokens.get(id);
  if (has && has.until > io.now()) return has.token;
  const a = await io.send(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", ...headers }, body: form(body) });
  if (a.status === 400 || a.status === 401) throw new ConnectorError(`${name} refused the sign-in details.${saidWhy(a.text) ? ` It said: ${saidWhy(a.text)}.` : ""}`);
  const j = read(check(a, name, "the sign-in"), name), t = str(j.access_token);
  if (!t) throw new ConnectorError(`${name} didn't give us a token. Check the sign-in details.`);
  tokens.set(id, { token: t, until: io.now() + Math.max(30, Number(j.expires_in ?? 300) - 60) * 1000 });
  return t;
}

// ─── Coupa ───────────────────────────────────────────────────────────────────
const coupaScope = (c: Config) => c.scope?.trim() || `core.suppliers.read core.suppliers.write${c.sendOrders ? " core.purchase_orders.read core.purchase_orders.write" : ""}`;
const coupaHead = async (c: Config, io: Io) => ({ ...JSON_TYPE, Authorization: `Bearer ${await token("Coupa", `${base(c.baseUrl)}/oauth2/token`, { grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret, scope: coupaScope(c) }, io)}` });
const coupa: Connector = {
  async test(c, io) {
    const a = await io.send(`${base(c.baseUrl)}/api/suppliers?limit=1`, { method: "GET", headers: await coupaHead(c, io), timeoutMs: 10000 });
    if (a.status !== 404) check(a, "Coupa", "the request");
    return "Signed in to Coupa and read its suppliers. Nothing has been sent.";
  },
  async send(c, r, known, io) {
    const headers = await coupaHead(c, io), root = `${base(c.baseUrl)}/api`;
    const find = async (what: string, by: string, value: string) => { const a = await io.send(`${root}/${what}?${by}=${encodeURIComponent(value)}&limit=1`, { method: "GET", headers }); return a.status === 404 ? null : str(path(read(check(a, "Coupa", "the search"), "Coupa").list, 0, "id")); };
    if (r.kind === "SUPPLIER") {
      const [given, ...family] = (r.contact ?? "").split(/\s+/), code = countryCode(r.address.country), id = known.id ?? await find("suppliers", "number", r.number) ?? await find("suppliers", "name", r.name);
      const body = tidy({ name: r.name, number: r.number, "display-name": r.legalName ?? r.name, status: r.active ? "active" : "inactive", website: r.website, "primary-contact": r.email ? { email: r.email, "name-given": given || r.name, "name-family": family.join(" ") || "-" } : undefined,
        "primary-address": r.address.line1 && code ? { street1: r.address.line1, street2: r.address.line2, city: r.address.city, state: r.address.state, "postal-code": r.address.postalCode, country: { code } } : undefined });
      const a = check(await io.send(`${root}/suppliers${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", headers, body: JSON.stringify(body) }), "Coupa", WHAT.SUPPLIER);
      return str(read(a, "Coupa").id) ?? id;
    }
    if (r.kind !== "ORDER") return null;
    const id = known.id ?? await find("purchase_orders", "po-number", r.number), lines = id ? path<unknown[]>(read(check(await io.send(`${root}/purchase_orders/${id}`, { method: "GET", headers }), "Coupa", "the search"), "Coupa"), "order-lines") ?? [] : [];
    const body = tidy({ type: "ExternalOrderHeader", "po-number": r.number, currency: { code: r.currency }, supplier: { id: known.supplier }, "order-lines": r.lines.map((l, i) => ({ id: str(path(lines.find(x => Number(path(x, "line-num")) === i + 1), "id")), type: "OrderQuantityLine", "line-num": i + 1, description: l.description.slice(0, 255), quantity: l.quantity, price: l.price, currency: { code: r.currency } })) });
    const a = check(await io.send(`${root}/purchase_orders${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", headers, body: JSON.stringify(body) }), "Coupa", WHAT.ORDER);
    return str(read(a, "Coupa").id) ?? id;
  },
};

// ─── NetSuite ────────────────────────────────────────────────────────────────
const pct = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, x => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
/** Pure: the OAuth 1.0 header NetSuite's token sign-in asks for. */
export function netsuiteAuth(c: Config, method: string, address: string, nonce: string, seconds: number): string {
  const u = new URL(address), o: Record<string, string> = { oauth_consumer_key: c.consumerKey, oauth_nonce: nonce, oauth_signature_method: "HMAC-SHA256", oauth_timestamp: String(seconds), oauth_token: c.tokenId, oauth_version: "1.0" };
  const all = [...Object.entries(o), ...u.searchParams.entries()].map(([k, v]) => [pct(k), pct(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(p => p.join("=")).join("&");
  const sign = createHmac("sha256", `${pct(c.consumerSecret)}&${pct(c.tokenSecret)}`).update([method, pct(u.origin + u.pathname), pct(all)].join("&")).digest("base64");
  return `OAuth ${Object.entries({ realm: c.accountId.trim().toUpperCase().replace(/-/g, "_"), ...o, oauth_signature: sign }).map(([k, v]) => `${k}="${pct(v)}"`).join(", ")}`;
}
function netsuiteRoot(c: Config) {
  const host = c.accountId.trim().toLowerCase().replace(/_/g, "-");
  if (!/^[a-z0-9-]{3,40}$/.test(host)) throw new ConnectorError("That isn't a NetSuite account ID. It looks like 1234567 or 1234567_SB1.");
  return `https://${host}.suitetalk.api.netsuite.com/services/rest/record/v1`;
}
const netsuite: Connector = {
  async test(c, io) {
    const at = `${netsuiteRoot(c)}/vendor?limit=1`;
    check(await io.send(at, { method: "GET", headers: { ...JSON_TYPE, Authorization: netsuiteAuth(c, "GET", at, randomBytes(12).toString("hex"), Math.floor(io.now() / 1000)) }, timeoutMs: 15000 }), "NetSuite", "the request");
    return "Signed in to NetSuite and read its vendors. Nothing has been sent.";
  },
  async send(c, r, known, io) {
    const root = netsuiteRoot(c), call = (method: "GET" | "PUT", at: string, body?: object) => io.send(at, { method, headers: { ...JSON_TYPE, Authorization: netsuiteAuth(c, method, at, randomBytes(12).toString("hex"), Math.floor(io.now() / 1000)) }, ...(body && { body: JSON.stringify(tidy(body)) }), timeoutMs: 25000 });
    // Saved under our own number, so sending again changes the same record instead of adding one.
    const put = async (record: string, number: string, body: object, replace = "") => {
      const at = `${root}/${record}/eid:${encodeURIComponent(number)}`, a = check(await call("PUT", at + replace, body), "NetSuite", WHAT[r.kind]), id = a.location?.match(/\/(\d+)$/)?.[1] ?? known.id;
      return id ?? str(read(check(await call("GET", at), "NetSuite", "the search"), "NetSuite").id);
    };
    const subsidiary = c.subsidiaryId ? { id: c.subsidiaryId } : undefined, account = { id: c.expenseAccountId };
    if (r.kind === "SUPPLIER") return put("vendor", r.number, { companyName: r.name, entityId: r.number, legalName: r.legalName, isPerson: false, email: r.email, phone: r.phone, url: r.website && /^https?:\/\//i.test(r.website) ? r.website : undefined, subsidiary, isInactive: !r.active });
    const expense = { items: amounts(r).map(l => ({ account, amount: l.amount, memo: l.text.slice(0, 300) })) }, entity = { id: known.supplier };
    if (r.kind === "ORDER") return put("purchaseOrder", r.number, { entity, subsidiary, currency: { refName: r.currency }, tranDate: r.date, dueDate: r.expected, memo: r.title?.slice(0, 300), otherRefNum: r.number.slice(0, 45), expense }, "?replace=expense");
    return put("vendorBill", r.ours, { entity, subsidiary, currency: { refName: r.currency }, tranId: r.number.slice(0, 45), tranDate: r.date, dueDate: r.due, memo: r.order ? `For ${r.order}` : undefined, expense }, "?replace=expense");
  },
};

// ─── QuickBooks Online ───────────────────────────────────────────────────────
async function intuit(c: Config, io: Io): Promise<string> {
  if (c.accessToken && Number(c.accessUntil) > io.now()) return c.accessToken;
  const a = await io.send("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Authorization: basic(c.clientId, c.clientSecret) }, body: form({ grant_type: "refresh_token", refresh_token: c.refreshToken }) });
  if (a.status === 400 || a.status === 401) throw new ConnectorError("QuickBooks refused the sign-in details. The refresh token may have run out: get a new one and replace the details.");
  const j = read(check(a, "QuickBooks", "the sign-in"), "QuickBooks"), t = str(j.access_token);
  if (!t) throw new ConnectorError("QuickBooks didn't give us a token. Check the sign-in details.");
  // Theirs replaces the old refresh token, which soon stops working, so it's saved before anything else happens.
  const fresh = { accessToken: t, accessUntil: String(io.now() + (Number(j.expires_in ?? 3600) - 300) * 1000), refreshToken: str(j.refresh_token) ?? c.refreshToken };
  Object.assign(c, fresh); await io.keep(fresh);
  return t;
}
const quickbooks: Connector = {
  async test(c, io) {
    const a = await io.send(`${qbo(c)}/companyinfo/${encodeURIComponent(c.realmId.trim())}?minorversion=75`, { method: "GET", headers: { ...JSON_TYPE, Authorization: `Bearer ${await intuit(c, io)}` }, timeoutMs: 15000 });
    const name = str(path(read(check(a, "QuickBooks", "the request"), "QuickBooks"), "CompanyInfo", "CompanyName"));
    return `Signed in to QuickBooks${name ? ` as ${name}` : ""}. Nothing has been sent.`;
  },
  async send(c, r, known, io) {
    const headers = { ...JSON_TYPE, Authorization: `Bearer ${await intuit(c, io)}` }, root = qbo(c), kind = r.kind === "SUPPLIER" ? "Vendor" : r.kind === "ORDER" ? "PurchaseOrder" : "Bill";
    const find = async (by: string, value: string) => path<Record<string, unknown>>(read(check(await io.send(`${root}/query?query=${encodeURIComponent(`select * from ${kind} where ${by} = '${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`)}&minorversion=75`, { method: "GET", headers }), "QuickBooks", "the search"), "QuickBooks"), "QueryResponse", kind, 0);
    // They want the version being changed, so the record is always looked at first.
    const was = known.id ? path<Record<string, unknown>>(read(check(await io.send(`${root}/${kind.toLowerCase()}/${encodeURIComponent(known.id)}?minorversion=75`, { method: "GET", headers }), "QuickBooks", "the search"), "QuickBooks"), kind) : r.kind === "SUPPLIER" ? await find("DisplayName", vendorName(r)) : undefined;
    const same = was ? { Id: str(was.Id), SyncToken: str(was.SyncToken), sparse: true } : {};
    const Line = r.kind === "SUPPLIER" ? [] : amounts(r).map(l => ({ DetailType: "AccountBasedExpenseLineDetail", Amount: l.amount, Description: l.text.slice(0, 4000), AccountBasedExpenseLineDetail: { AccountRef: { value: c.expenseAccountId } } }));
    const body = r.kind === "SUPPLIER" ? { ...same, DisplayName: vendorName(r), CompanyName: r.name.slice(0, 100), PrintOnCheckName: (r.legalName ?? r.name).slice(0, 110), AcctNum: r.number, PrimaryEmailAddr: { Address: r.email }, PrimaryPhone: { FreeFormNumber: r.phone?.slice(0, 30) }, WebAddr: { URI: r.website && /^https?:\/\//i.test(r.website) ? r.website : undefined }, BillAddr: { Line1: r.address.line1, Line2: r.address.line2, City: r.address.city, CountrySubDivisionCode: r.address.state, PostalCode: r.address.postalCode, Country: r.address.country }, Active: r.active }
      : { ...same, VendorRef: { value: known.supplier }, TxnDate: r.date, DueDate: r.kind === "INVOICE" ? r.due : r.expected, DocNumber: r.number.slice(0, 21), CurrencyRef: { value: r.currency }, PrivateNote: r.kind === "INVOICE" ? [r.ours, r.order && `for ${r.order}`].filter(Boolean).join(", ") : [r.number, r.title].filter(Boolean).join(", "), ...(r.kind === "ORDER" && { APAccountRef: { value: c.payablesAccountId } }), Line };
    const a = check(await io.send(`${root}/${kind.toLowerCase()}?minorversion=75&requestid=${known.once.slice(0, 36)}`, { method: "POST", headers, body: JSON.stringify(tidy(body)) }), "QuickBooks", WHAT[r.kind]);
    return str(path(read(a, "QuickBooks"), kind, "Id")) ?? known.id;
  },
};
const qbo = (c: Config) => `https://${c.sandbox ? "sandbox-" : ""}quickbooks.api.intuit.com/v3/company/${encodeURIComponent(c.realmId.trim())}`;
/** Names there can't hold a colon, a tab or a line break, and aren't longer than 100. */
const vendorName = (r: SupplierRecord) => r.name.replace(/[:\t\r\n]+/g, " ").trim().slice(0, 100);

// ─── Xero ────────────────────────────────────────────────────────────────────
const XERO = "https://api.xero.com/api.xro/2.0";
const xeroHead = async (c: Config, io: Io) => ({ ...JSON_TYPE, Authorization: `Bearer ${await token("Xero", "https://identity.xero.com/connect/token", { grant_type: "client_credentials", scope: c.scope?.trim() || "accounting.contacts accounting.invoices" }, io, { Authorization: basic(c.clientId, c.clientSecret) })}` });
const xero: Connector = {
  async test(c, io) {
    check(await io.send(`${XERO}/Contacts?page=1&pageSize=1`, { method: "GET", headers: await xeroHead(c, io), timeoutMs: 15000 }), "Xero", "the request");
    return "Signed in to Xero and read its contacts. Nothing has been sent.";
  },
  async send(c, r, known, io) {
    const headers = { ...await xeroHead(c, io), "Idempotency-Key": known.once };
    const post = async (what: string, one: object, id: string) => { const a = check(await io.send(`${XERO}/${what}`, { method: "POST", headers, body: JSON.stringify({ [what]: [tidy(one)] }) }), "Xero", WHAT[r.kind]); return str(path(read(a, "Xero"), what, 0, id)) ?? known.id; };
    if (r.kind === "SUPPLIER") {
      const at = `${XERO}/Contacts?where=${encodeURIComponent(`Name=="${r.name.replace(/"/g, "")}"`)}`, id = known.id ?? str(path(read(check(await io.send(at, { method: "GET", headers }), "Xero", "the search"), "Xero"), "Contacts", 0, "ContactID"));
      return post("Contacts", { ContactID: id, Name: r.name.slice(0, 255), ContactNumber: r.number, EmailAddress: r.email, TaxNumber: r.taxId?.slice(0, 50), ContactStatus: r.active ? "ACTIVE" : undefined, Phones: r.phone ? [{ PhoneType: "DEFAULT", PhoneNumber: r.phone.slice(0, 50) }] : undefined, Addresses: r.address.line1 ? [{ AddressType: "POBOX", AddressLine1: r.address.line1, AddressLine2: r.address.line2, City: r.address.city, Region: r.address.state, PostalCode: r.address.postalCode, Country: r.address.country }] : undefined }, "ContactID");
    }
    const LineItems = amounts(r).map(l => ({ Description: l.text.slice(0, 4000), Quantity: 1, UnitAmount: l.amount, AccountCode: c.expenseAccount })), all = { Contact: { ContactID: known.supplier }, Date: r.date, CurrencyCode: r.currency, LineAmountTypes: "NoTax", LineItems };
    if (r.kind === "ORDER") return post("PurchaseOrders", { ...all, PurchaseOrderID: known.id, PurchaseOrderNumber: r.number, Reference: r.title?.slice(0, 255), DeliveryDate: r.expected, Status: "AUTHORISED" }, "PurchaseOrderID");
    return post("Invoices", { ...all, InvoiceID: known.id, Type: "ACCPAY", InvoiceNumber: r.number, DueDate: r.due ?? r.date, Status: c.expenseAccount ? "AUTHORISED" : "DRAFT" }, "InvoiceID");
  },
};

// ─── Tally Prime ─────────────────────────────────────────────────────────────
const esc = (s: string | number | null | undefined) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tag = (name: string, value: string | number | null | undefined) => (value === null || value === undefined || value === "" ? "" : `<${name}>${esc(value)}</${name}>`);
const envelope = (report: string, company: string, message: string) => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES>${tag("SVCURRENTCOMPANY", company)}</STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${message}</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
/** Pure: the supplier as a ledger, or an approved invoice as a purchase voucher. What's owed is a credit, which Tally writes as positive, and what it's for is negative. */
export function tallyXml(c: Config, r: SupplierRecord | InvoiceRecord): string {
  if (r.kind === "SUPPLIER") return envelope("All Masters", c.companyName, `<LEDGER NAME="${esc(r.name)}" ACTION="Create"><NAME.LIST TYPE="String">${tag("NAME", r.name)}${tag("NAME", r.number)}</NAME.LIST>${tag("PARENT", "Sundry Creditors")}${tag("ISBILLWISEON", "Yes")}${r.address.line1 ? `<ADDRESS.LIST TYPE="String">${[r.address.line1, r.address.line2, r.address.city].map(x => tag("ADDRESS", x)).join("")}</ADDRESS.LIST>` : ""}${tag("LEDSTATENAME", r.address.state)}${tag("PINCODE", r.address.postalCode)}${tag("COUNTRYOFRESIDENCE", r.address.country)}${tag("LEDGERCONTACT", r.contact)}${tag("LEDGERPHONE", r.phone)}${tag("EMAIL", r.email)}${/^\d{2}[A-Z]{5}\d{4}[A-Z]\w{3}$/i.test(r.taxId ?? "") ? tag("PARTYGSTIN", r.taxId) : ""}</LEDGER>`);
  const tax = c.taxLedger ? r.tax : 0, goods = Math.round((r.total - tax) * 100) / 100, date = r.date.replace(/-/g, ""), entry = (ledger: string, amount: number, more = "") => `<ALLLEDGERENTRIES.LIST>${tag("LEDGERNAME", ledger)}${tag("ISDEEMEDPOSITIVE", amount < 0 ? "Yes" : "No")}${tag("AMOUNT", amount.toFixed(2))}${more}</ALLLEDGERENTRIES.LIST>`;
  return envelope("Vouchers", c.companyName, `<VOUCHER REMOTEID="ocriwa-${esc(r.id)}" VCHTYPE="Purchase" ACTION="Create">${tag("DATE", date)}${tag("VOUCHERTYPENAME", "Purchase")}${tag("REFERENCE", r.number)}${tag("REFERENCEDATE", date)}${tag("NARRATION", [r.ours, r.order && `for ${r.order}`].filter(Boolean).join(", "))}${tag("PARTYLEDGERNAME", r.supplier.name)}${entry(r.supplier.name, r.total, `<BILLALLOCATIONS.LIST>${tag("NAME", r.number)}${tag("BILLTYPE", "New Ref")}${tag("AMOUNT", r.total.toFixed(2))}</BILLALLOCATIONS.LIST>`)}${entry(c.purchaseLedger, -goods)}${tax ? entry(c.taxLedger, -tax) : ""}</VOUCHER>`);
}
/** Pure: why Tally didn't take it, or null. It answers "OK" either way, so the counts inside decide. */
export function tallyProblem(text: string): string | null {
  const n = (t: string) => Number(text.match(new RegExp(`<${t}>\\s*(\\d+)`, "i"))?.[1] ?? 0), why = text.match(/<LINEERROR>([^<]{1,300})/i)?.[1]?.trim();
  if (why) return why.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  if (!/<(CREATED|ALTERED|IGNORED)>/i.test(text)) return "the answer didn't come from Tally";
  return n("ERRORS") > 0 || n("EXCEPTIONS") > 0 ? "it reported an error without saying which" : n("CREATED") + n("ALTERED") + n("IGNORED") > 0 ? null : "nothing was saved";
}
const tallyHead = (c: Config) => ({ "Content-Type": "text/xml; charset=utf-8", ...(c.username && { Authorization: basic(c.username, c.password ?? "") }) });
const tally: Connector = {
  async test(c, io) {
    const a = check(await io.send(base(c.gatewayUrl), { method: "POST", headers: tallyHead(c), timeoutMs: 10000, body: `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>List of Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>XML (Data Interchange)</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>` }), "Tally", "the request");
    if (!/<ENVELOPE|<RESPONSE/i.test(a.text)) throw new ConnectorError("Something answered at that address, but it isn't Tally. Check the address and that Tally runs as a server.");
    if (/<COMPANY/i.test(a.text) && !a.text.toLowerCase().includes(esc(c.companyName).toLowerCase())) throw new ConnectorError(`Tally answered, but "${c.companyName}" isn't open there. Open it, or check how its name is written.`);
    return "Tally answered. Nothing has been sent.";
  },
  async send(c, r, known, io) {
    if (r.kind === "ORDER") return null;
    const a = check(await io.send(base(c.gatewayUrl), { method: "POST", headers: tallyHead(c), body: tallyXml(c, r), timeoutMs: 25000 }), "Tally", WHAT[r.kind]), why = tallyProblem(a.text);
    // A supplier who is there under the same name already is what we wanted.
    if (why && !(r.kind === "SUPPLIER" && /already exists|duplicate/i.test(why))) throw new ConnectorError(`Tally didn't accept ${WHAT[r.kind]}: ${why.replace(/[.\s]+$/, "")}.`);
    return known.id ?? (r.kind === "SUPPLIER" ? r.name : text1(a.text, "LASTVCHID"));
  },
};
const text1 = (x: string, t: string) => x.match(new RegExp(`<${t}>\\s*([^<\\s]{1,40})`, "i"))?.[1] ?? null;

// ─── An address on the customer's side ───────────────────────────────────────
const ADDRESS: Record<Entity, string> = { SUPPLIER: "suppliersUrl", ORDER: "ordersUrl", INVOICE: "invoicesUrl" };
const gateway = (name: string): Connector => {
  const head = async (c: Config, io: Io) => ({
    ...JSON_TYPE, ...(c.apiKey && { [/^[A-Za-z0-9-]{1,60}$/.test(c.apiKeyHeader?.trim() ?? "") ? c.apiKeyHeader.trim() : "apiKey"]: c.apiKey }),
    ...(c.clientId && c.clientSecret && { Authorization: c.tokenUrl ? `Bearer ${await token(name, c.tokenUrl.trim(), { grant_type: "client_credentials", scope: c.scope?.trim() }, io, { Authorization: basic(c.clientId, c.clientSecret) })}` : basic(c.clientId, c.clientSecret) }),
  });
  return {
    async test(c, io) {
      const a = await io.send(c.suppliersUrl.trim(), { method: "GET", headers: await head(c, io), timeoutMs: 10000 });
      if (a.status === 404) throw new ConnectorError("Reached the server, but it has nothing at that address. Your integration team needs to add it.");
      // Many such addresses only take records being sent, and say so.
      if (a.status !== 400 && a.status !== 405 && a.status !== 415) check(a, name, "the request");
      return "The address answered. Nothing has been sent, so the first supplier is the real check.";
    },
    async send(c, r, known, io) {
      const { supplier, ...own } = r.kind === "SUPPLIER" ? { ...r, supplier: undefined } : r, { kind, id, ...rest } = own;
      const a = check(await io.send(c[ADDRESS[kind]].trim(), { method: "POST", headers: { ...await head(c, io), "Idempotency-Key": known.once }, body: JSON.stringify({ type: kind, externalId: id, theirId: known.id, ...rest, ...(supplier && { supplier: { externalId: supplier.id, theirId: known.supplier, number: supplier.number, name: supplier.name, taxId: supplier.taxId } }) }) }), name, WHAT[kind]);
      try { const j = JSON.parse(a.text); return str(j?.id) ?? str(j?.supplierId) ?? str(j?.orderId) ?? str(j?.invoiceId) ?? known.id; } catch { return known.id; }
    },
  };
};

export const CONNECTORS: Record<string, Connector> = { coupa, netsuite, quickbooks, xero, tally, sap_ariba: gateway("SAP Ariba"), ivalua: gateway("Ivalua"), gep: gateway("GEP SMART"), zycus: gateway("Zycus"), jaggaer: gateway("JAGGAER"), basware: gateway("Basware") };

/** Pure: whether this kind of record goes there, with what has been filled in. */
export function takes(key: string, entity: Entity, c: Config): boolean {
  if (!(key in CONNECTORS)) return false;
  if (key === "coupa") return entity === "SUPPLIER" || (entity === "ORDER" && !!c.sendOrders);
  if (key === "netsuite") return entity === "SUPPLIER" || !!c.expenseAccountId;
  if (key === "quickbooks") return entity === "SUPPLIER" || (!!c.expenseAccountId && (entity === "INVOICE" || !!c.payablesAccountId));
  if (key === "xero") return true;
  if (key === "tally") return entity === "SUPPLIER" || (entity === "INVOICE" && !!c.purchaseLedger);
  return !!c[ADDRESS[entity]]?.trim();
}
export type { OrderRecord };
