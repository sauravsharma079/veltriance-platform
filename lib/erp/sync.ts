import { prisma } from "@/lib/prisma";
import { createHash } from "node:crypto";
import type { Integration, Supplier, SiteBankAccount, SupplierOnboardingProfile, SupplierSite } from "@prisma/client";
import { sendOutbound } from "@/lib/erp/outbound";
import { readTestAnswer, type TestResult } from "@/lib/erp/test-result";
import { RELAY_KEYS } from "@/lib/integrations-catalog";
import { unseal } from "@/lib/integrations/vault";
import { bankAccount } from "@/lib/supplier-rules";
import { atHome } from "@/lib/supplier-sites-server";
import { errorDetail, errorMessage } from "@/lib/errors";

// Generic outbound supplier sync. This is deliberately NOT a certified per-vendor SAP/
// Oracle/Workday/NetSuite connector — each of those needs a real OAuth2 token dance,
// vendor-specific payload shape, and a live tenant to test against, none of which are
// available here. What this genuinely does: POST the supplier as JSON to whatever
// endpoint + credentials the org configured on the Connect an Integration page
// (/integrations), using whichever auth material is present. In practice
// this is how most enterprises actually land ERP integrations anyway — through an
// iPaaS/middleware layer (SAP BTP, Oracle Integration Cloud, MuleSoft, etc.) that
// exposes a single REST endpoint in front of the real ERP. Point that endpoint at the
// values captured on connect and this will work end to end; a raw SAP/Oracle/Workday
// tenant URL entered directly will need that middleware layer in between.

export type ErpSyncResult = { ok: boolean; message: string; erpSupplierId?: string };

function buildAuthHeaders(config: Record<string, unknown>): Record<string, string> {
  const headers: Record<string, string> = {};
  const str = (k: string) => (typeof config[k] === "string" ? (config[k] as string) : undefined);

  const username = str("username"), password = str("password");
  const apiKey = str("apiKey"), accessToken = str("accessToken");
  const clientId = str("clientId"), clientSecret = str("clientSecret");

  if (username && password) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  } else if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else if (clientId && clientSecret) {
    // No token endpoint is known for arbitrary vendors — send credentials as headers
    // for a middleware layer to consume, rather than guessing an OAuth2 token URL.
    headers["X-Client-Id"] = clientId;
    headers["X-Client-Secret"] = clientSecret;
  }
  return headers;
}

function targetUrl(config: Record<string, unknown>): string | null {
  for (const key of ["baseUrl", "systemUrl", "instanceUrl", "environmentUrl", "middlewareUrl", "apiUrl", "gatewayUrl"]) {
    const v = config[key];
    if (typeof v === "string" && v.trim()) return v.replace(/\/$/, "");
  }
  return null;
}

type Full = Omit<Supplier, "portalTokenHash"> & { onboardingProfile?: SupplierOnboardingProfile | null; sites?: (SupplierSite & { bankAccounts: SiteBankAccount[] })[] };
/** What a supplier has to be loaded with to be sent. */
export const TO_SEND = { onboardingProfile: true, sites: { include: { bankAccounts: { where: { status: "APPROVED" } } } } } as const;

/** One of the supplier's places. Where its money goes is said outright, so an empty account can't be taken for the supplier's own. */
function sitePayload(supplier: Full, site: NonNullable<Full["sites"]>[number]) {
  const s = atHome(site, { ...supplier, onboardingProfile: supplier.onboardingProfile }), own = s.getsPaid && !s.isMain, a = own ? site.bankAccounts.find(b => b.status === "APPROVED") : undefined;
  return {
    externalId: s.id, name: s.name, code: s.code, main: s.isMain, active: s.active, takesOrders: s.takesOrders, shipsGoods: s.shipsGoods, taxId: s.taxId,
    address: { line1: s.addressLine1, line2: s.addressLine2, city: s.city, state: s.state, postalCode: s.postalCode, country: s.country },
    contact: { name: s.contactName, email: s.contactEmail, phone: s.contactPhone },
    paymentTerms: s.paymentTerms ?? supplier.paymentTerms, currency: s.currency ?? supplier.currency,
    payTo: !own ? "SUPPLIER_ACCOUNT" : a ? "OWN_ACCOUNT" : "ON_HOLD",
    bank: a ? { name: a.bankName, accountNumber: a.number, routingNumber: a.routing, swiftCode: a.swift, accountHolder: a.holder, country: a.country } : null,
  };
}

export function buildSupplierPayload(supplier: Full) {
  // Turned down or blocked while in review, whatever account they'd been given by then was never approved by anyone.
  const approved = supplier.status === "ACTIVE" || !!supplier.approvedAt || supplier.onboardingStage === "ACTIVE";
  const bank = approved ? bankAccount(supplier, supplier.onboardingProfile) : null;
  // Reasonably common vendor-master field names; the receiving middleware/ERP should
  // remap to its own schema. Not a substitute for a certified per-vendor field map.
  return {
    externalId: supplier.id,
    name: supplier.name,
    code: supplier.code,
    taxId: supplier.taxId,
    dunsNumber: supplier.dunsNumber,
    address: {
      line1: supplier.addressLine1, line2: supplier.addressLine2,
      city: supplier.city, state: supplier.state, postalCode: supplier.postalCode, country: supplier.country,
    },
    contact: { name: supplier.contactName, email: supplier.contactEmail, phone: supplier.contactPhone },
    paymentTerms: supplier.paymentTerms,
    currency: supplier.currency,
    bank: { name: bank?.name ?? null, accountNumber: bank?.number ?? null, routingNumber: bank?.routing ?? null, accountHolder: bank?.holder ?? null },
    category: supplier.category,
    status: supplier.status,
    // Only for a supplier with more than one place. Always in the same order, so the same facts give the same record.
    sites: [...(supplier.sites ?? [])].sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.id.localeCompare(b.id)).map(s => sitePayload(supplier, s)),
  };
}
/** Pure: changes whenever anything the ERP is told would be different. */
export const fingerprint = (supplier: Full) => createHash("sha256").update(JSON.stringify(buildSupplierPayload(supplier))).digest("hex");

/** The ERP supplier records go to. With several connected, the first one that was. */
export const connectedErp = (organizationId: string, id?: string) => prisma.integration.findFirst({ where: { organizationId, key: { in: RELAY_KEYS }, ...(id ? { id } : { status: "CONNECTED" }) }, orderBy: { createdAt: "asc" } });

function noAnswer(e: unknown): string {
  console.error("[erp]", errorDetail(e));
  return errorMessage(e, "it didn't answer. Check the address on the connection page");
}

/** The other system's own explanation, when it gave one a person can read. An Admin needs it to fix the record. */
export function theirReason(text: string): string {
  let said: unknown;
  try { const j = JSON.parse(text); said = j?.error?.message ?? j?.message ?? j?.error; } catch { return ""; }
  const plain = typeof said === "string" && said.length <= 200 ? errorMessage(said, "") : "";
  return plain ? ` It said: ${plain}` : "";
}

export async function syncSupplierToErp(supplier: Full, integration: Integration): Promise<ErpSyncResult> {
  const config = unseal(integration.config);
  if (!config) return { ok: false, message: `The saved details for ${integration.name} can't be opened any more. Enter them again under Connections.` };
  const url = targetUrl(config);
  if (!url) return { ok: false, message: `No endpoint URL configured for ${integration.name}. Set it on the integration's connection page.` };

  const headers: Record<string, string> = { "Content-Type": "application/json", ...buildAuthHeaders(config) };
  const payload = buildSupplierPayload(supplier);

  try {
    const { status, text } = await sendOutbound(`${url}/veltriance/suppliers`, { method: "POST", headers, body: JSON.stringify(payload) });
    if (status >= 300 && status < 400) return { ok: false, message: `${integration.name} redirected us somewhere else (${status}), so the supplier wasn't sent. Check the address on the connection page.` };
    if (status < 200 || status >= 300) {
      console.error(`[erp sync] ${status}:`, text.slice(0, 300));
      return { ok: false, message: `${integration.name} didn't accept the supplier (code ${status}).${theirReason(text)}` };
    }
    let erpSupplierId: string | undefined;
    try {
      const json = JSON.parse(text);
      erpSupplierId = json?.id ?? json?.supplierId ?? json?.vendorId ?? undefined;
    } catch { /* non-JSON response is fine, still a success */ }
    return { ok: true, message: `Synced to ${integration.name}${erpSupplierId ? ` as ${erpSupplierId}` : ""}.`, erpSupplierId };
  } catch (e) {
    return { ok: false, message: `Couldn't reach ${integration.name}: ${noAnswer(e)}.` };
  }
}

/** Asks the exact address supplier records go to, with the same sign-in details, without sending a supplier. */
export async function testConnection(name: string, config: Record<string, unknown>): Promise<TestResult> {
  const url = targetUrl(config);
  if (!url) return { ok: false, message: "There's no address to contact. Fill in the URL first." };
  try {
    const { status } = await sendOutbound(`${url}/veltriance/suppliers`, { method: "GET", headers: buildAuthHeaders(config), timeoutMs: 10000 });
    return readTestAnswer(name, status);
  } catch (e) {
    return { ok: false, message: `Couldn't reach ${name}: ${noAnswer(e)}.` };
  }
}

export async function syncSupplierAndLog(supplierId: string, integrationId: string): Promise<ErpSyncResult> {
  const [supplier, integration] = await Promise.all([
    prisma.supplier.findUnique({ where: { id: supplierId }, include: TO_SEND }),
    prisma.integration.findUnique({ where: { id: integrationId } }),
  ]);
  if (!supplier) return { ok: false, message: "Supplier not found." };
  // Bank details nobody has approved yet stay here.
  if (supplier.status === "PENDING_APPROVAL") return { ok: false, message: `${supplier.name} has to be approved before they're sent to the ERP.` };
  if (!integration) return { ok: false, message: "Integration not found." };
  if (integration.organizationId !== supplier.organizationId) return { ok: false, message: "Integration does not belong to this organization." };
  if (integration.status !== "CONNECTED") return { ok: false, message: `${integration.name} is not connected — connect it first from Integrations.` };

  await prisma.supplier.update({ where: { id: supplierId }, data: { erpSyncStatus: "SYNCING" } });
  const result = await syncSupplierToErp(supplier, integration);

  await Promise.all([
    prisma.supplier.update({
      where: { id: supplierId },
      data: {
        erpSyncStatus: result.ok ? "SYNCED" : "FAILED",
        erpSyncedAt: result.ok ? new Date() : supplier.erpSyncedAt,
        ...(result.ok && { erpSent: fingerprint(supplier) }),
        ...(result.erpSupplierId && { erpSupplierId: result.erpSupplierId }),
      },
    }),
    prisma.integration.update({
      where: { id: integrationId },
      data: result.ok
        ? { lastSyncAt: new Date(), syncCount: { increment: 1 }, lastError: null }
        : { errorCount: { increment: 1 }, lastError: result.message },
    }),
    prisma.integrationLog.create({
      data: {
        integrationId,
        level: result.ok ? "SUCCESS" : "ERROR",
        event: result.ok ? "SYNC_SUCCESS" : "SYNC_ERROR",
        message: result.message,
        meta: { supplierId, supplierName: supplier.name },
      },
    }),
  ]);

  return result;
}
