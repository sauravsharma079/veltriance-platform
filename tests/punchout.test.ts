import { test } from "node:test";
import assert from "node:assert/strict";
import { basketIn, buildOrderRequest, hasDangerousXmlDeclarations, parsePunchOutOrderMessage, parsePunchOutSetupResponse, type OrderToSend } from "../lib/cxml";
import { addressInUse } from "../lib/contracts";
import { partFrom, termsOf } from "../lib/lines";

const item = (part: string, price: string, quantity = "2", description = "Desk") =>
  `<ItemIn quantity="${quantity}"><ItemID><SupplierPartID>${part}</SupplierPartID></ItemID><ItemDetail><UnitPrice><Money currency="USD">${price}</Money></UnitPrice><Description xml:lang="en">${description}</Description><UnitOfMeasure>EA</UnitOfMeasure></ItemDetail></ItemIn>`;
const cart = (items: string, cookie = "c-1") => parsePunchOutOrderMessage(`<?xml version="1.0"?><cXML><Message><PunchOutOrderMessage><BuyerCookie>${cookie}</BuyerCookie>${items}</PunchOutOrderMessage></Message></cXML>`);

test("a part number comes back exactly as the supplier wrote it", () => {
  const parts = ["0012", "12.0", "1E5", "0x1F", "123456789012345678901", "A-0012", "+91 1", "true", "12"];
  assert.deepEqual(cart(parts.map(p => item(p, "5")).join("")).items.map(i => i.supplierPartId), parts);
});

test("descriptions and our own reference that look like numbers are kept too", () => {
  const c = cart(item("1", "5", "1", "007"), "0012e45");
  assert.equal(c.items[0].description, "007"); assert.equal(c.buyerCookie, "0012e45");
});

test("prices and quantities are still numbers, commas included", () => {
  const price = (p: string) => cart(item("A", p)).items[0].unitPrice;
  assert.deepEqual(["19.90", ".5", "1e3", "1,200.00", "12,34,567.50", "1,234,567.5", " 42 ", "", "free"].map(price), [19.9, 0.5, 1000, 1200, 1234567.5, 1234567.5, 42, 0, 0]);
  assert.deepEqual(["3", "1.50", "1,000", ""].map(q => cart(item("A", "5", q)).items[0].quantity), [3, 1.5, 1000, 1]);
});

test("a shop's start page and its refusals still read the same", () => {
  assert.deepEqual(parsePunchOutSetupResponse(`<cXML><Response><Status code="200" text="OK"/><PunchOutSetupResponse><StartPage><URL>https://s.test/a?b=1&amp;c=2</URL></StartPage></PunchOutSetupResponse></Response></cXML>`), { ok: true, startPageUrl: "https://s.test/a?b=1&c=2" });
  assert.deepEqual(parsePunchOutSetupResponse(`<cXML><Response><Status code="401">0401</Status></Response></cXML>`), { ok: false, statusCode: "401", statusText: "0401" });
});

const HEAD = `<!DOCTYPE cXML SYSTEM "http://xml.cxml.org/schemas/cXML/1.2.014/cXML.dtd">`;
const message = (head: string, body = item("0012", "5")) => `<?xml version="1.0" encoding="UTF-8"?>\n${head}\n<cXML><Message><PunchOutOrderMessage><BuyerCookie>c</BuyerCookie>${body}</PunchOutOrderMessage></Message></cXML>`;

test("the standard first line is accepted, in the ways shops write it", () => {
  for (const h of ["", HEAD, HEAD.replace(/"/g, "'"), HEAD.replace("http:", "https:"), HEAD.replace("xml.cxml.org", "xml.cXML.org"), HEAD.replace("1.2.014/cXML.dtd", "1.2.045/Fulfill.dtd")]) {
    assert.equal(hasDangerousXmlDeclarations(message(h)), false, h);
    assert.equal(parsePunchOutOrderMessage(message(h)).items[0].supplierPartId, "0012");
  }
});

test("anything declared beyond it is still refused", () => {
  const bad = [
    `<!DOCTYPE cXML [<!ENTITY a "b">]>`, HEAD.replace(">", ` [<!ENTITY a SYSTEM "file:///etc/passwd">]>`), `<!DOCTYPE foo SYSTEM "http://xml.cxml.org/schemas/cXML/1.2.014/cXML.dtd">`,
    HEAD.replace("xml.cxml.org", "evil.example"), HEAD.replace("xml.cxml.org", "xml.cxml.org.evil.example"), HEAD.replace("http://xml.cxml.org", "file:///etc"), HEAD + HEAD, HEAD + `<!ENTITY a "b">`, `<!DOCTYPE cXML PUBLIC "x" "http://xml.cxml.org/a.dtd">`, `<!doctype cXML>`, `<!-- x -->${HEAD}`,
  ];
  for (const h of bad) { assert.equal(hasDangerousXmlDeclarations(message(h)), true, h); assert.throws(() => parsePunchOutOrderMessage(message(h)), /disallowed/); }
  assert.equal(parsePunchOutSetupResponse(`${bad[1]}<cXML/>`).ok, false);
});

test("a basket is read however the shop encoded it", () => {
  const xml = message(HEAD, item("7", "5", "1", "Shirt, 50% cotton + 100%25 wool, é ₹"));
  const form = (name: string, value: string) => new URLSearchParams([[name, value]]), twice = encodeURIComponent(xml);
  for (const f of [form("cxml-urlencoded", xml), form("cxml-urlencoded", twice), form("cXML-urlencoded", twice), form("cxml-urlencoded", twice.replace(/%20/g, "+")), form("cxml-base64", Buffer.from(xml).toString("base64")), new URLSearchParams(form("cxml-urlencoded", xml).toString())]) assert.equal(basketIn(f), xml);
  assert.equal(basketIn(form("other", "x")), null);
  assert.equal(basketIn(form("cxml-urlencoded", "%zz")), "%zz");
});

const order = (lineItems: Partial<OrderToSend["lineItems"][number]>[]): OrderToSend => ({ poNumber: "PO-1", currency: "INR", totalAmount: "100", deliveryAddress: "Pune & West", notes: null, supplier: { name: "Nova" }, site: null, organization: { name: "Meridian" }, lineItems: lineItems.map(l => ({ description: "Desk", itemType: "GOODS", quantity: "1", unitPrice: "5", pricingType: "QUANTITY", unit: null, partNumber: null, ...l })) });

test("an electronic order carries the supplier's part number, never the line's position", () => {
  const xml = buildOrderRequest(order([{ partNumber: "0012" }, { partNumber: "A&<1" }, {}]));
  assert.deepEqual([...xml.matchAll(/<SupplierPartID>(.*?)<\/SupplierPartID>/g)].map(m => m[1]), ["0012", "A&amp;&lt;1", ""]);
  assert.deepEqual([...xml.matchAll(/<ItemOut [^>]*>/g)].map(m => m[0].includes(`isAdHoc="yes"`)), [false, false, true]);
  assert.ok(!xml.includes("ItemIn") && !xml.includes("Part number"));
});

test("each change to an order is a message of its own that names the one before", () => {
  const ids = [0, 1, 2].map(n => buildOrderRequest(order([{}]), n)).map(x => [x.match(/payloadID="([^"]+)"/)![1], x.match(/DocumentReference payloadID="([^"]+)"/)?.[1], x.match(/ type="(\w+)"/)![1]]);
  assert.deepEqual(ids, [["PO-1@veltriance", undefined, "new"], ["PO-1-1@veltriance", "PO-1@veltriance", "update"], ["PO-1-2@veltriance", "PO-1-1@veltriance", "update"]]);
});

test("the part number comes from the request only when there's no doubt which one it is", () => {
  const l = (description: string, partNumber: string | null, supplierId: string | null = null) => ({ description, partNumber, supplierId });
  assert.equal(partFrom([l("Desk", "0012", "nova"), l("Lamp", "9")], " desk ", "nova"), "0012");
  assert.equal(partFrom([l("Desk", "0012")], "Desk", "nova"), "0012");
  assert.equal(partFrom([l("Desk", "0012", "nova")], "Desk", "other"), null);
  assert.equal(partFrom([l("Desk", "1", "nova"), l("Desk", "2", "nova")], "Desk", "nova"), null);
  assert.equal(partFrom([l("Desk", "1", "nova"), l("Desk", null, "nova")], "Desk", "nova"), null);
  assert.equal(partFrom(null, "Desk"), null);
  assert.deepEqual(termsOf({ itemType: "GOODS", partNumber: "0012" }), ["Part number 0012"]);
  assert.deepEqual(termsOf({ itemType: "GOODS", scope: "x" }), []);
});

test("people come back from a shop to the address they're signed in at, and never to someone else's", () => {
  const was = process.env.NEXT_PUBLIC_ROOT_DOMAIN; delete process.env.NEXT_PUBLIC_ROOT_DOMAIN;
  try {
    for (const [host, to] of [["app.veltriance.com", "https://app.veltriance.com"], ["Acme.app.veltriance.com", "https://acme.app.veltriance.com"], ["acme.localhost:3000", "http://acme.localhost:3000"], ["127.0.0.1:3000", "http://127.0.0.1:3000"]]) assert.equal(addressInUse(host), to);
    for (const host of [null, "", "veltriance-platform.vercel.app", "evil.example", "app.veltriance.com.evil.example", "evilapp.veltriance.com", "evil.example/.app.veltriance.com", "a@b.app.veltriance.com", "localhost.evil.example"]) assert.equal(addressInUse(host), "https://app.veltriance.com", String(host));
  } finally { if (was !== undefined) process.env.NEXT_PUBLIC_ROOT_DOMAIN = was; }
});
