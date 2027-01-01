import { XMLParser } from "fast-xml-parser";
import { chargeFor, termsOf } from "@/lib/lines";

export function escapeXml(s: string): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The line nearly every cXML message starts with. It only names the published format, and nothing may be declared inside it. */
const STANDARD_HEADER = /^(\uFEFF?\s*(?:<\?xml[^<>]*\?>\s*)?)<!DOCTYPE\s+cXML\s+SYSTEM\s+(?:"https?:\/\/xml\.cxml\.org\/[\w./-]*"|'https?:\/\/xml\.cxml\.org\/[\w./-]*')\s*>/i;
const withoutHeader = (raw: string) => raw.replace(STANDARD_HEADER, "$1");

/**
 * Defense-in-depth: fast-xml-parser doesn't fetch or expand anything a message
 * declares, but apart from that one standard line we reject any DOCTYPE/ENTITY
 * before it's even parsed, in case a hostile or compromised "supplier" tries an
 * XXE / entity-expansion style attack against the punchout callback.
 */
export function hasDangerousXmlDeclarations(raw: string): boolean {
  return /<!(DOCTYPE|ENTITY)/i.test(withoutHeader(raw));
}

/**
 * The basket inside the form a shop posts back. The standard has it encoded twice, but some shops do it once, and then a
 * "%" in a product's name is just a "%". Encoded text never holds a bare "+", so there it stands for a space.
 */
export function basketIn(form: URLSearchParams): string | null {
  const field = (name: string) => [...form].find(([k]) => k.toLowerCase() === name)?.[1].trim();
  const text = field("cxml-urlencoded"), packed = field("cxml-base64");
  if (!text) return packed ? Buffer.from(packed, "base64").toString("utf8") : null;
  if (text.replace(/^\uFEFF/, "").startsWith("<")) return text;
  try { return decodeURIComponent(text.replace(/\+/g, " ")); } catch { return text; }
}

// Values stay as written. Left to itself the parser turns anything like a number into one, so part number "0012" became 12.
function xmlParser() {
  return new XMLParser({ ignoreAttributes: false, parseTagValue: false, attributeNamePrefix: "@_", isArray: (name) => name === "ItemIn" });
}

export type PunchOutSetupParams = {
  buyerCookie: string;
  fromDomain: string; fromIdentity: string;
  toDomain: string; toIdentity: string;
  senderDomain: string; senderIdentity: string; sharedSecret: string;
  browserFormPostUrl: string;
  userEmail: string;
};

/**
 * Builds a cXML 1.2 PunchOutSetupRequest. Every value sourced from
 * admin-entered config or user data is escaped — none of it can be trusted
 * to be free of XML metacharacters.
 */
export function buildPunchOutSetupRequest(p: PunchOutSetupParams): string {
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE cXML SYSTEM "http://xml.cxml.org/schemas/cXML/1.2.014/cXML.dtd">
<cXML payloadID="${escapeXml(p.buyerCookie)}@veltriance" timestamp="${now}">
  <Header>
    <From><Credential domain="${escapeXml(p.fromDomain)}"><Identity>${escapeXml(p.fromIdentity)}</Identity></Credential></From>
    <To><Credential domain="${escapeXml(p.toDomain)}"><Identity>${escapeXml(p.toIdentity)}</Identity></Credential></To>
    <Sender>
      <Credential domain="${escapeXml(p.senderDomain)}">
        <Identity>${escapeXml(p.senderIdentity)}</Identity>
        <SharedSecret>${escapeXml(p.sharedSecret)}</SharedSecret>
      </Credential>
      <UserAgent>Ocriwa/1.0</UserAgent>
    </Sender>
  </Header>
  <Request>
    <PunchOutSetupRequest operation="create">
      <BuyerCookie>${escapeXml(p.buyerCookie)}</BuyerCookie>
      <Extrinsic name="UserEmail">${escapeXml(p.userEmail)}</Extrinsic>
      <BrowserFormPost>
        <URL>${escapeXml(p.browserFormPostUrl)}</URL>
      </BrowserFormPost>
    </PunchOutSetupRequest>
  </Request>
</cXML>`;
}

export type PunchOutSetupResult =
  | { ok: true; startPageUrl: string }
  | { ok: false; statusCode: string; statusText: string };

export function parsePunchOutSetupResponse(xml: string): PunchOutSetupResult {
  if (hasDangerousXmlDeclarations(xml)) {
    return { ok: false, statusCode: "400", statusText: "Response contained a disallowed DOCTYPE/ENTITY declaration" };
  }
  let doc: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- parsed XML is untyped
  try { doc = xmlParser().parse(withoutHeader(xml)); } catch { return { ok: false, statusCode: "502", statusText: "Malformed XML response" }; }

  const response = doc?.cXML?.Response;
  const status = response?.Status;
  const code = String(status?.["@_code"] ?? "");
  if (code !== "200") {
    return { ok: false, statusCode: code || "502", statusText: String(status?.["@_text"] ?? status?.["#text"] ?? "Unknown error from supplier") };
  }
  const startPageUrl = response?.PunchOutSetupResponse?.StartPage?.URL;
  if (!startPageUrl || typeof startPageUrl !== "string") {
    return { ok: false, statusCode: "502", statusText: "Response missing PunchOutSetupResponse/StartPage/URL" };
  }
  return { ok: true, startPageUrl };
}

export type PunchOutCartItem = {
  supplierPartId: string; description: string; unitPrice: number; currency: string; quantity: number; unitOfMeasure: string;
};
export type PunchOutOrderMessage = { buyerCookie: string; items: PunchOutCartItem[] };

function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "object") return String(node["#text"] ?? "");
  return String(node);
}

/** "1,200.00" is one thousand two hundred; parseFloat alone stops at the comma and says 1. */
function numberIn(s: string): number {
  const t = s.trim();
  return parseFloat(/^[+-]?(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d*)?$/.test(t) ? t.replace(/,/g, "") : t);
}

export function parsePunchOutOrderMessage(xml: string): PunchOutOrderMessage {
  if (hasDangerousXmlDeclarations(xml)) throw new Error("Payload contains a disallowed DOCTYPE/ENTITY declaration");
  const doc = xmlParser().parse(withoutHeader(xml));
  const msg = doc?.cXML?.Message?.PunchOutOrderMessage;
  if (!msg) throw new Error("Not a PunchOutOrderMessage");

  const buyerCookie = String(msg.BuyerCookie ?? "").trim();
  if (!buyerCookie) throw new Error("Missing BuyerCookie");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawItems: Record<string, any>[] = Array.isArray(msg.ItemIn) ? msg.ItemIn : msg.ItemIn ? [msg.ItemIn] : [];
  const items: PunchOutCartItem[] = rawItems.map((it) => {
    const money = it?.ItemDetail?.UnitPrice?.Money;
    return {
      supplierPartId: textOf(it?.ItemID?.SupplierPartID),
      description: textOf(it?.ItemDetail?.Description) || "Punchout item",
      unitPrice: numberIn(textOf(money)) || 0,
      currency: (typeof money === "object" ? money?.["@_currency"] : null) || "INR",
      quantity: numberIn(String(it?.["@_quantity"] ?? "1")) || 1,
      unitOfMeasure: textOf(it?.ItemDetail?.UnitOfMeasure) || "EA",
    };
  });
  return { buyerCookie, items };
}

type OrderLine = Parameters<typeof termsOf>[0] & { description: string; quantity: unknown; unitPrice: unknown; pricingType: string; unit: string | null; partNumber: string | null };
export type OrderToSend = {
  poNumber: string; currency: string; totalAmount: unknown; deliveryAddress: string | null; notes: string | null;
  supplier: { name: string } | null; site: { name: string; code: string | null } | null; organization: { name: string }; lineItems: OrderLine[];
};
/** The standard codes for time, which is how services are counted. */
const UOM: Record<string, string> = { hours: "HUR", days: "DAY", weeks: "WEE", months: "MON" };

/** An order as the supplier's system takes it. `change` is 0 for a new order, then the number of each change to it. */
export function buildOrderRequest(po: OrderToSend, change = 0): string {
  const now = new Date().toISOString(), x = escapeXml, org = x(po.organization.name);
  // Every message needs a number of its own, or a change is taken for a copy of the order and dropped.
  const ref = (n: number) => `${x(po.poNumber)}${n ? `-${n}` : ""}@veltriance`;
  const party = (name: string, more = "") => `<Credential domain="DUNS"><Identity>${name}</Identity></Credential>${more}`;
  // Without a part number the item is marked as one that isn't in the supplier's catalogue. A made-up number could match the wrong thing.
  const lines = po.lineItems.map((l, i) => `
      <ItemOut quantity="${l.quantity}" lineNumber="${i + 1}"${l.partNumber ? "" : ` isAdHoc="yes"`}>
        <ItemID><SupplierPartID>${x(l.partNumber ?? "")}</SupplierPartID></ItemID>
        <ItemDetail>
          <UnitPrice><Money currency="${x(po.currency)}">${l.unitPrice}</Money></UnitPrice>
          <Description xml:lang="en">${x([l.description, ...termsOf({ ...l, partNumber: null })].join(". "))}</Description>
          <UnitOfMeasure>${UOM[chargeFor(l.pricingType === "AMOUNT", l.unit)] ?? "EA"}</UnitOfMeasure>
          <Classification domain="UNSPSC">44000000</Classification>
        </ItemDetail>
      </ItemOut>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE cXML SYSTEM "http://xml.cxml.org/schemas/cXML/1.2.014/cXML.dtd">
<cXML timestamp="${now}" payloadID="${ref(change)}">
  <Header>
    <From>${party(org)}</From>
    <To>${party(x(po.supplier?.name ?? "Supplier"))}</To>
    <Sender>${party(org, "<UserAgent>Ocriwa/1.0</UserAgent>")}</Sender>
  </Header>
  <Request>
    <OrderRequest>
      <OrderRequestHeader orderID="${x(po.poNumber)}" orderDate="${now}" type="${change ? "update" : "new"}">
        <Total><Money currency="${x(po.currency)}">${po.totalAmount}</Money></Total>${po.deliveryAddress ? `
        <ShipTo><Address><Name xml:lang="en">${x(po.deliveryAddress)}</Name></Address></ShipTo>` : ""}
        <BillTo><Address><Name xml:lang="en">${org}</Name></Address></BillTo>${po.notes ? `
        <Comments xml:lang="en">${x(po.notes)}</Comments>` : ""}${change ? `
        <DocumentReference payloadID="${ref(change - 1)}"/>` : ""}${po.site ? `
        <Extrinsic name="SupplierSite">${x(po.site.code ?? po.site.name)}</Extrinsic>` : ""}
      </OrderRequestHeader>${lines}
    </OrderRequest>
  </Request>
</cXML>`;
}
