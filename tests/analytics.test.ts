import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { buildReport, change, NO_CATEGORY, say, type Facts, type InvoiceFact, type OrderFact, type RequestFact } from "@/lib/analytics/build";
import { readChoice } from "@/lib/analytics/load";
import { C, fileName, HEAT, numberFormat } from "@/lib/analytics/look";
import { reportPdf } from "@/lib/analytics/pdf";
import { reportSlides } from "@/lib/analytics/pptx";
import { reportWorkbook } from "@/lib/analytics/xlsx";
import { stepNow, stretchesOf } from "@/lib/home-requests";
import type { JourneyItem } from "@/lib/requisition-journey";

const now = new Date(2027, 0, 20, 12), on = (y: number, m: number, d: number) => new Date(y, m - 1, d, 10);
const order = (o: Partial<OrderFact>): OrderFact => ({ id: "o", number: "PO-1", at: on(2027, 1, 5), amount: 100, currency: "GBP", status: "SENT", supplierId: "a", supplier: "Alpha", country: null, risk: null, category: "IT", department: "Finance", costCentre: null, account: null, requester: "Kim", due: null, arrived: null, services: 0, requestSubmitted: null, ...o });
const request = (r: Partial<RequestFact>): RequestFact => ({ id: "r", number: "REQ-1", title: "Laptops", at: on(2027, 1, 4), amount: 100, currency: "GBP", status: "APPROVED", category: "IT", department: "Finance", requester: "Kim", source: "FORM", automatic: false, decided: null, ordered: false, delivered: false, steps: [], ...r });
const invoice = (i: Partial<InvoiceFact>): InvoiceFact => ({ id: "i", number: "INV-1", supplier: "Alpha", at: on(2027, 1, 6), due: null, paid: null, amount: 50, currency: "GBP", status: "MATCHED", overridden: false, category: "IT", department: "Finance", ...i });
const facts = (f: Partial<Facts> = {}): Facts => ({ company: "Acme & Sons", currency: "GBP", now, choice: { months: 3, category: null, department: null, currency: null }, has: { invoices: true, contracts: true, sourcing: true, risk: true }, firstOrder: new Map([["a", on(2026, 1, 1)], ["b", on(2026, 12, 1)]]), orders: [], requests: [], invoices: [], contracts: [], quotes: [], ...f });
const figure = (f: Facts, sec: string, key: string) => buildReport(f).sections.find(s => s.key === sec)!.figures.find(x => x.key === key)!;
const block = (f: Facts, sec: string, key: string) => buildReport(f).sections.find(s => s.key === sec)!.blocks.find(x => x.key === key);

const FULL = facts({
  orders: [
    order({ id: "1", amount: 600, due: on(2027, 1, 10), arrived: on(2027, 1, 9), status: "RECEIVED", risk: "HIGH" }), order({ id: "2", amount: 300, supplierId: "b", supplier: "=Beta", category: "Travel", department: "People", at: on(2026, 12, 2), due: on(2026, 12, 10), arrived: on(2026, 12, 20), status: "CLOSED", account: "6100 Travel" }),
    order({ id: "3", amount: 100, category: NO_CATEGORY }), order({ id: "4", amount: 999, currency: "USD" }), order({ id: "5", amount: 500, at: on(2026, 9, 1) }), order({ id: "6", amount: 400, at: on(2026, 10, 30) }),
  ],
  requests: [request({ decided: on(2027, 1, 6), ordered: true, steps: [{ label: "Manager", days: 2 }] }), request({ id: "r2", automatic: true, source: "CHATBOT" }), request({ id: "r3", status: "REJECTED", decided: on(2027, 1, 14) }), request({ id: "r4", at: on(2026, 9, 9) })],
  invoices: [invoice({}), invoice({ id: "i2", status: "EXCEPTION", due: on(2027, 1, 10), amount: 70 }), invoice({ id: "i3", at: on(2026, 5, 1), due: on(2026, 6, 1), status: "RECEIVED", amount: 30 }), invoice({ id: "i4", status: "REJECTED", amount: 1000 })],
  contracts: [{ id: "c", number: "CON-1", title: "Frame", supplierId: "a", supplier: "Alpha", status: "ACTIVE", start: on(2026, 12, 1), end: on(2027, 2, 1), value: 10, currency: "GBP" }],
  quotes: [{ id: "q", number: "RFX-1", title: "Chairs", at: on(2027, 1, 3), currency: "GBP", category: "IT", won: 80, all: [80, 100, 120] }, { id: "q2", number: "RFX-2", title: "Alone", at: on(2027, 1, 3), currency: "GBP", category: "IT", won: 80, all: [80] }],
});

test("spending counts this stretch only, against the same stretch before", () => {
  const f = figure(FULL, "overview", "ordered");
  // Three months to 20 January start on 1 November; the three before start on 1 August and stop at 20 October.
  assert.equal(f.value, 1000); assert.equal(f.before, 500);
  assert.equal(change(f)?.text, "100% more");
  assert.equal(buildReport(FULL).otherCurrencies, 1);
});
test("a category or department narrows everything", () => {
  const only = { ...FULL, choice: { ...FULL.choice, category: "Travel" } };
  assert.equal(figure(only, "overview", "ordered").value, 300); assert.equal(figure(only, "overview", "requests").value, 0);
  assert.deepEqual(buildReport(only).filters, [{ label: "Category", value: "Travel" }]);
});
test("approvals: how long, and how many needed nobody", () => {
  assert.equal(figure(FULL, "requests", "approval").value, 6); // two days and ten days
  assert.equal(figure(FULL, "requests", "hands").value, 50); assert.equal(Math.round(figure(FULL, "requests", "refused").value!), 33);
});
test("suppliers: deliveries, first use and risk", () => {
  assert.equal(figure(FULL, "suppliers", "ontime").value, 50); assert.equal(figure(FULL, "suppliers", "fresh").value, 1);
  assert.match(block(FULL, "suppliers", "risk")!.title, /£600 went to suppliers rated high risk/);
});
test("invoices: a rejected one isn't owed, an old unpaid one still is", () => {
  assert.equal(figure(FULL, "invoices", "invoiced").value, 120); assert.equal(figure(FULL, "invoices", "overdue").value, 100);
});
test("contracts cover only what was ordered while they ran, and a lone quote saves nothing", () => {
  assert.equal(figure(FULL, "agreements", "contracted").value, 70); assert.equal(figure(FULL, "agreements", "saved").value, 20); assert.equal(figure(FULL, "agreements", "soon").value, 1);
});
test("modules that aren't in the plan leave no trace", () => {
  const r = buildReport({ ...FULL, has: { invoices: false, contracts: false, sourcing: false, risk: false } });
  assert.deepEqual(r.sections.map(s => s.key), ["overview", "spending", "suppliers", "requests"]); assert.ok(!r.sheets.some(s => /Invoices|Contracts/.test(s.name)));
  assert.ok(!JSON.stringify(r.sections).match(/contract|quote|risk/i));
});
test("nothing to show says so, and claims nothing", () => {
  const r = buildReport(facts());
  assert.ok(r.sections.every(s => s.blocks.length === 0 && s.empty)); assert.deepEqual(r.points, []); assert.deepEqual(r.sheets, []);
});
test("the address can only ask for real choices", () => {
  assert.deepEqual(readChoice({ months: "12", currency: "INR", category: " IT " }), { months: 12, category: "IT", department: null, currency: "INR" });
  assert.deepEqual(readChoice({ months: "999", currency: "rupees", category: ["a"] }), { months: 6, category: null, department: null, currency: null });
});
test("figures read well", () => {
  assert.equal(say(null, "days", "GBP"), "–"); assert.equal(say(0.4, "days", "GBP"), "Under a day"); assert.equal(say(1, "days", "GBP"), "1 day"); assert.equal(say(41.6, "percent", "GBP"), "42%");
  assert.equal(change({ key: "", label: "", unit: "days", value: 2, before: 5, better: "down" })?.good, true); assert.equal(change({ key: "", label: "", unit: "money", value: 2, before: 0 }), null);
});

test("the colours in files are the ones on screen", () => {
  const css = readFileSync("app/globals.css", "utf8"), token = (n: string) => css.match(new RegExp(`--color-${n}:\\s*#([0-9a-f]{6})`, "i"))?.[1].toUpperCase();
  assert.deepEqual([C.brand, C.soft, C.tint, C.ink, C.ordered, C.asked, C.pale, C.good], ["brand", "brand-soft", "brand-tint", "ink", "ordered", "asked", "ordered-pale", "good"].map(token)); assert.deepEqual(HEAT.slice(1), [1, 2, 3, 4, 5].map(i => token(`heat-${i}`)));
});
test("the workbook holds the figures, charts tied to cells, and words that can't run", () => {
  const z = unzipSync(reportWorkbook(buildReport(FULL))), names = Object.keys(z), all = names.filter(n => n.endsWith(".xml")).map(n => strFromU8(z[n]));
  assert.match(strFromU8(z["xl/workbook.xml"]), /name="Summary".*name="Overview".*name="Order list".*name="Contract list"/);
  assert.ok(names.filter(n => n.startsWith("xl/charts/")).length >= 12); assert.ok(all.some(x => /<c:f>'Overview'!\$C\$\d+:\$C\$\d+<\/c:f>/.test(x)));
  const sheets = names.filter(n => n.startsWith("xl/worksheets/sheet")).map(n => strFromU8(z[n])).join(""); assert.ok(!sheets.includes("<f>")); assert.ok(sheets.includes("=Beta")); assert.ok(sheets.includes("Acme &amp; Sons"));
});
test("characters Office can't read are left out instead of spoiling the file", () => {
  const z = unzipSync(reportWorkbook(buildReport(facts({ orders: [order({ supplier: "A\u0000l\u0007pha \ud83d" })] })))); assert.ok(Object.entries(z).some(([n, b]) => n.includes("sheet") && strFromU8(b).includes("Alpha ")));
});
test("the slides have a chart behind every picture, with its own numbers", () => {
  const z = unzipSync(reportSlides(buildReport(FULL), readFileSync("lib/analytics/cover.jpg"))), names = Object.keys(z), charts = names.filter(n => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(charts.length >= 12); assert.equal(names.filter(n => n.startsWith("ppt/embeddings/")).length, charts.length); assert.match(strFromU8(z["ppt/slides/slide1.xml"]), /Acme &amp; Sons/);
});
test("the PDF is made, even with nothing in it or letters the font doesn't have", async () => {
  const art = { regular: readFileSync("lib/analytics/fonts/NotoSans-Regular.ttf"), bold: readFileSync("lib/analytics/fonts/NotoSans-SemiBold.ttf"), cover: readFileSync("lib/analytics/cover.jpg") };
  for (const f of [FULL, facts(), facts({ company: "株式会社 ₹", orders: [order({ supplier: "供应商" })] })]) assert.equal(Buffer.from(await reportPdf(buildReport(f), art)).subarray(0, 5).toString(), "%PDF-");
});
test("files are named and money is written the local way", () => {
  assert.equal(fileName(buildReport(FULL), "pdf"), "acme-sons-analytics-2027-01-20.pdf"); assert.equal(fileName(buildReport(facts({ company: "株式会社" })), "xlsx"), "company-analytics-2027-01-20.xlsx");
  assert.match(numberFormat("money", "INR"), /##\\,##\\,##0/); assert.equal(numberFormat("money", "JPY", true), '"JP¥"#,##0'); assert.equal(numberFormat("money", "GBP", true), '"£"#,##0.00');
});

const step = (key: string, state: JourneyItem["state"], o: Partial<JourneyItem> = {}) => ({ key, title: key, state, ...o }) as JourneyItem;
test("home: a request shows only the stretches it goes through, and the step it's on", () => {
  const items = [step("manager", "done", { timed: true } as never), step("finance", "now", { timed: true } as never), step("onboard-a", "next"), step("contract", "next"), step("order", "next"), step("delivery", "next")];
  assert.deepEqual(stretchesOf(items).map(s => `${s.label}: ${s.state}`), ["Approval: now", "Supplier onboarding: next", "Contract: next", "Order: next", "Delivery: next"]);
  assert.equal(stepNow(items).key, "finance"); assert.equal(stepNow([step("a", "done"), step("b", "stopped"), step("c", "now")]).key, "b"); assert.equal(stepNow([step("a", "done"), step("b", "done")]).key, "b");
});
