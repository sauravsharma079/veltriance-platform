import { tellChannel } from "@/lib/integrations/chat";
import { tellOthers } from "@/lib/integrations/deliver";
import { publicBaseUrl } from "@/lib/contracts";
import { buildOrderRequest } from "@/lib/cxml";
import { prisma } from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { howMuch, LINE_ORDER, termsOf } from "@/lib/lines";
import { sendBlocker, WITH_APPROVAL } from "@/lib/order-approval";
import { greeting, MAIN, siteProblem, withSite } from "@/lib/supplier-sites";
import { contractBlocker, startContracts } from "@/lib/request-contract";
import { vendorReadiness } from "@/lib/vendors";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

export type SendResult =
  | { method: string; detail: string; changeOrderNumber: number }
  | { error: string; status: number; /** It only waits for a signed contract, and goes out by itself. */ waits?: "contract" };

/**
 * Transmits a PO to its supplier — EMAIL, cXML, or MANUAL — and marks it SENT.
 * Shared by the manual "Send" button (app/api/purchase-orders/[id]/send),
 * automatic transmission right after a requisition is approved (no more
 * DRAFT-and-wait-for-review), and the change-order "Revise" flow (which sets
 * isChangeOrder so the email/cXML clearly reads as a revision, not a new PO).
 */
export async function sendPurchaseOrder(opts: {
  poId: string;
  organizationId: string;
  supabase?: SupabaseClient; // no longer used; kept so existing callers still compile
  method?: "EMAIL" | "CXML" | "MANUAL";
  supplierEmailOverride?: string;
  actorName?: string;
  actorId?: string;
  isChangeOrder?: boolean;
  /** What a change order changes, and why. */
  changed?: { reason: string | null; summary: string[] };
  unsigned?: boolean; // sent by another system, so there is no person to sign it
}): Promise<SendResult> {
  const { poId, organizationId, isChangeOrder } = opts;

  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    include: {
      supplier: true,
      site: true,
      lineItems: { orderBy: LINE_ORDER },
      organization: { select: { name: true } },
      requisition: WITH_APPROVAL.requisition,
      changes: WITH_APPROVAL.changes,
    },
  });
  if (!po || po.organizationId !== organizationId) return { error: "Not found", status: 404 };
  if (!isChangeOrder && po.status !== "DRAFT") return { error: "PO has already been sent", status: 422 };
  // The one way out for every order, so nothing reaches a supplier that nobody approved. Changes have their own approval.
  const unapproved = isChangeOrder ? null : sendBlocker(po);
  if (unapproved) return { error: unapproved, status: 422 };
  // Never place an order with a vendor who hasn't finished onboarding and been approved. The PO stays
  // a draft (auto-send after approval simply doesn't happen) until they're Active.
  if (po.supplier) {
    const ready = vendorReadiness(po.supplier);
    if (ready.ready === false) return { error: ready.reason, status: 422 };
  }
  const unsigned = isChangeOrder ? null : await contractBlocker(po);
  if (unsigned) {
    await startContracts({ requisitionId: po.requisitionId!, organizationId }).catch(e => console.error("[order] contract not started:", e));
    return { error: unsigned, status: 422, waits: "contract" };
  }
  // A site that has been stopped takes nothing new. Changes to what it already has still reach it.
  const closed = isChangeOrder ? null : siteProblem(po.site);
  if (closed) return { error: closed, status: 422 };

  const method = opts.method ?? po.routingMethod;
  const actorName = opts.actorName ?? "Procurement";
  const orderLabel = isChangeOrder ? `Change Order #${po.changeOrderNumber + 1} to PO ${po.poNumber}` : `Purchase Order ${po.poNumber}`;

  let result: { method: string; detail: string };

  // ── EMAIL routing ───────────────────────────────────────────────────────
  if (method === "EMAIL") {
    const toEmail = opts.supplierEmailOverride ?? po.supplierEmail ?? po.site?.contactEmail ?? po.supplier?.contactEmail;
    if (!toEmail) return { error: "No supplier email address on file. Add one before sending.", status: 422 };

    const linesSummary = po.lineItems
      .map((li) => [`  • ${li.description}: ${li.pricingType === "AMOUNT" ? "fixed price" : `${howMuch(li)} at ${money(Number(li.unitPrice), po.currency)}${li.unit ? "" : " each"}`}, total ${money(Number(li.lineTotal), po.currency)}`, ...termsOf(li).map(t => `    ${t.replace(/\n/g, "\n    ")}`)].join("\n"))
      .join("\n");

    const changed = opts.changed?.summary.length ? `
What changed:
${opts.changed.summary.map(x => `  • ${x}`).join("\n")}
${opts.changed.reason ? `
Reason: ${opts.changed.reason}
` : ""}` : "";
    const emailBody = `
Dear ${greeting(po.supplier, po.site)},

${orderLabel} has been issued by ${po.organization.name}.
${changed}
PO Number: ${po.poNumber}${isChangeOrder ? `\nChange Order: #${po.changeOrderNumber + 1}` : ""}${po.site && po.site.name !== MAIN && po.supplier ? `\nFor:       ${withSite(po.supplier.name, po.site)}` : ""}
Currency:  ${po.currency}
Total:     ${money(Number(po.totalAmount), po.currency)}
Payment Terms: ${po.paymentTerms ?? "Standard"}

Line Items:
${linesSummary}

${po.notes ? `Notes: ${po.notes}\n` : ""}
Please confirm this ${isChangeOrder ? "change order" : "PO"} and send your invoice in the supplier portal (sign in with this email address, no password needed):
${publicBaseUrl()}/supplier

Regards,
${opts.unsigned ? "" : `${actorName}\n`}${po.organization.name}
    `.trim();

    // Previously this called supabase.auth.admin.inviteUserByEmail, which sends
    // an account-invite email (not the PO) and isn't permitted for a normal
    // session — so the supplier never received the order while the UI said it had.
    const sent = await sendEmail({
      to: toEmail,
      subject: `${isChangeOrder ? "Change order" : "Purchase order"} ${po.poNumber} from ${po.organization.name}`,
      text: emailBody,
    });
    if (sent.sent === false) return { error: `Could not email the supplier: ${sent.reason}`, status: 502 };

    result = { method: "EMAIL", detail: `${isChangeOrder ? "Change order" : "PO"} emailed to ${toEmail}` };
  }

  // ── cXML routing ────────────────────────────────────────────────────────
  else if (method === "CXML") {
    const endpoint = po.cxmlEndpoint ?? po.site?.cxmlEndpoint ?? po.supplier?.cxmlEndpoint ?? po.supplier?.website;
    if (!endpoint) return { error: "No cXML endpoint configured for this PO or supplier.", status: 422 };

    const cxmlPayload = buildOrderRequest(po, isChangeOrder ? po.changeOrderNumber + 1 : 0);

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: cxmlPayload,
    }).catch(() => null);

    if (!response || !response.ok) {
      return { error: `cXML delivery failed — endpoint responded with ${response?.status ?? "network error"}`, status: 502 };
    }

    result = { method: "CXML", detail: `cXML Order${isChangeOrder ? "Update" : "Request"} posted to ${endpoint}` };
  }

  // ── MANUAL routing ───────────────────────────────────────────────────────
  else {
    result = { method: "MANUAL", detail: `PO marked as sent manually${isChangeOrder ? " (change order)" : ""}` };
  }

  const changeOrderNumber = isChangeOrder ? po.changeOrderNumber + 1 : po.changeOrderNumber;
  await prisma.purchaseOrder.update({
    where: { id: poId },
    data: { status: isChangeOrder && po.status === "PARTIALLY_RECEIVED" ? po.status : "SENT", issuedAt: new Date(), routingMethod: method, changeOrderNumber },
  });

  await logAudit({
    organizationId, userId: opts.actorId, userName: actorName,
    action: "SENT", entity: "PURCHASE_ORDER", entityId: poId, entityLabel: po.poNumber,
    details: { method: result.method, isChangeOrder: !!isChangeOrder, changeOrderNumber },
  });

  tellOthers(organizationId, "ORDER", poId);
  tellChannel(organizationId, { title: isChangeOrder ? "An order was changed" : "An order went out", text: `${po.poNumber} ${isChangeOrder ? "was sent again, with changes, to" : "was sent to"} ${po.supplier?.name ?? "the supplier"}${po.requisition ? ` for "${po.requisition.title}"` : ""}.`, path: `/purchase-orders/${poId}`, button: "Open the order" });

  return { ...result, changeOrderNumber };
}
