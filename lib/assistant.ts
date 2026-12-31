import type { Organization } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { activeDelegators } from "@/lib/approval-delegation";
import { approvalQueue } from "@/lib/approval-queue";
import { day } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { INVOICE_WORDS } from "@/lib/order-status";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { orderHeadline } from "@/lib/order-journey";
import { canEditSupplier, orderScopeFor } from "@/lib/permissions";
import { nameKey } from "@/lib/intake/supplier-match";
import { checklistFor } from "@/lib/onboarding";
import { canSeeRequisition } from "@/lib/requisition-access";
import { headline } from "@/lib/requisition-journey";
import { supplierHeadline } from "@/lib/supplier-journey";
import type { RiskBreakdown } from "@/lib/supplier-risk";
import { ownChange, supplierRights } from "@/lib/supplier-rules";

// The small helper on every page. It looks things up rather than guessing, and hands anything to buy to the request
// assistant. No AI: every sentence here is either fixed or read from the record.

export type Found = { text: string; links: { label: string; href: string; detail?: string }[] };
type Me = { id: string; role: string };

const reqInclude = { lineItems: { select: { itemType: true } }, requestor: { select: { name: true } }, approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } }, purchaseOrders: { select: { id: true, poNumber: true, status: true, expectedDelivery: true, changes: WITH_APPROVAL.changes, supplier: { select: { name: true, status: true } } }, orderBy: { createdAt: "asc" } } } as const;

/** What a message is about. Pure. */
export function intentOf(text: string): { kind: "record"; ref: string } | { kind: "mine" | "approvals" | "buy" | "receive" | "invoice" | "rules" | "unknown" } {
  const t = text.toLowerCase(), ref = text.toUpperCase().match(/\b(REQ|PO|INV)-?(\d{4})-?(\d{1,9})\b/);
  if (ref) return { kind: "record", ref: `${ref[1]}-${ref[2]}-${ref[3].padStart(5, "0")}` };
  if (/\b(approv\w*|decide|waiting (on|for) me)\b/.test(t) && !/\bmy (request|order)/.test(t)) return { kind: /\b(who|rule|limit|threshold|policy|how)\b/.test(t) ? "rules" : "approvals" };
  if (/\b(where|status|track|progress|happened|happening)\b/.test(t) || /\bmy (requests?|orders?|requisitions?)\b/.test(t)) return { kind: "mine" };
  if (/\b(arrived|received?|delivered|goods receipt)\b/.test(t)) return { kind: "receive" };
  if (/\binvoices?\b/.test(t)) return { kind: "invoice" };
  if (/\b(buy|order|purchase|need|want|get|request|quote)\b/.test(t) || /^\s*\d+\s+\w/.test(t)) return { kind: "buy" };
  return { kind: "unknown" };
}
const talk = (text: string) => ({ label: "Start this request", href: `/dashboard/intake?say=${encodeURIComponent(text.slice(0, 1500))}` });
const NEW = { label: "New request", href: "/dashboard/intake" };

/** What a question about suppliers is after, or null when it's about something else. Pure. */
export function supplierIntent(text: string): "add" | "document" | "waiting" | "risk" | "needs" | "find" | null {
  const t = text.toLowerCase(), about = /\b(suppliers?|vendors?)\b/.test(t);
  if (/\b(upload|attach|add|send)\b.*\b(documents?|certificates?|files?)\b/.test(t)) return "document";
  if (/\b(add|new|onboard|invite|register)\b.*\b(supplier|vendor)\b/.test(t) || /^\s*(onboard|invite|register)\s+\S/.test(t)) return "add";
  if (/\b(buy|purchase|order)\b/.test(t)) return null;
  if (about && /\b(which|what|who|how many|list|any)\b/.test(t) && /\b(waiting|review|onboarding|pending|stuck|approv\w*)\b/.test(t)) return "waiting";
  if (/\b(risk|risky|rated|rating|score)\b/.test(t)) return "risk";
  if (/\b(missing|outstanding)\b|\bstill\b.*\b(needs?|to send|waiting|to do)\b|\bonboard(ed|ing)\b/.test(t)) return "needs";
  return about && /\b(find|show|open|search|where|status|look)\b/.test(t) ? "find" : null;
}

/** The suppliers a message names: by code, by whole name, or by its first telling word. Several means we have to ask. Pure. */
export function suppliersIn<S extends { name: string; code: string | null }>(text: string, all: S[]): S[] {
  const said = ` ${nameKey(text)} `, code = text.toUpperCase().match(/\bSUP-?\d+\b/)?.[0].replace("-", "");
  if (code) return all.filter(s => s.code?.toUpperCase().replace("-", "") === code);
  const whole = all.filter(s => said.includes(` ${nameKey(s.name)} `));
  // "Nova Systems" also contains "Nova": the longer name is the one that was meant.
  if (whole.length) return whole.filter(s => !whole.some(o => o !== s && nameKey(o.name) !== nameKey(s.name) && ` ${nameKey(o.name)} `.includes(` ${nameKey(s.name)} `)));
  return all.filter(s => { const w = nameKey(s.name).split(" ")[0]; return w.length >= 4 && said.includes(` ${w} `); });
}

const ADD = { label: "Add a supplier", href: "/dashboard/suppliers/new" };
async function lookAtSuppliers(org: Organization, me: Me, text: string, what: NonNullable<ReturnType<typeof supplierIntent>>, here: string | null): Promise<Found> {
  const buyer = me.role === "PROCUREMENT" || me.role === "ADMIN", onboarding = hasModule(org, "SUPPLIER_RISK");
  if (what === "add") {
    const more = text.replace(/\b(how|do|can|i|we|to|a|an|the|please|add|new|onboard|invite|register|suppliers?|vendors?)\b|[?.!]/gi, " ").trim();
    return { text: hasModule(org, "INTAKE_TO_PO") ? "I'll fill in what I can for you to check. If you want to buy from them straight away, name them in a request instead and they're set up as part of it." : "I'll fill in what I can for you to check.", links: [{ ...ADD, ...(more.length > 2 && { href: `${ADD.href}?say=${encodeURIComponent(text.slice(0, 1500))}` }) }, ...(hasModule(org, "INTAKE_TO_PO") ? [NEW] : [])] };
  }
  if (what === "waiting") {
    const where = { organizationId: org.id, status: "PENDING_APPROVAL" as const, ...(!buyer && { requestedById: me.id }) };
    const [rows, n] = await Promise.all([prisma.supplier.findMany({ where, orderBy: [{ portalSubmittedAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 4, select: { id: true, name: true, contactEmail: true, portalSubmittedAt: true, portalInvitedAt: true } }), prisma.supplier.count({ where })]);
    if (!n) return { text: buyer ? "No supplier is waiting to be approved." : "None of the suppliers you asked for are waiting.", links: [] };
    return { text: `${n === 1 ? "One supplier isn't" : `${n} suppliers aren't`} approved yet${n > rows.length ? ". The first ones" : ""}:`, links: rows.map(s => ({ label: s.name, href: `/dashboard/suppliers/${s.id}`, detail: !onboarding ? "Waiting for a decision" : s.portalSubmittedAt ? "They've finished. Ready for a decision" : s.portalInvitedAt ? "Filling in their details" : s.contactEmail ? "Not invited yet" : "No email address yet" })) };
  }
  const all = await prisma.supplier.findMany({ where: { organizationId: org.id }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" }, take: 5000 });
  const named = suppliersIn(text, all), hits = named.length ? named : all.filter(s => s.id === here);
  if (hits.length === 0) return { text: what === "find" ? "I can't find a supplier by that name. Check the spelling, or add them." : "Which supplier? Give me their name or code.", links: what === "find" ? [ADD, { label: "All suppliers", href: "/dashboard/suppliers" }] : [{ label: "All suppliers", href: "/dashboard/suppliers" }] };
  if (hits.length > 1) return { text: "Which one do you mean?", links: hits.slice(0, 5).map(s => ({ label: s.name, href: `/dashboard/suppliers/${s.id}`, detail: s.code ?? undefined })) };
  const s = await prisma.supplier.findUniqueOrThrow({ where: { id: hits[0].id }, include: { requestedBy: { select: { name: true } } } });
  const rights = supplierRights(me, s, await canEditSupplier(me, s)), open = { label: `Open ${s.name}`, href: `/dashboard/suppliers/${s.id}` };
  if (what === "document") return rights.work && onboarding ? { text: `Open ${s.name} and use "Upload a document" under Documents. The supplier can also upload it through their own link.`, links: [open] } : { text: "Documents are added by the supplier through their own link, or by Procurement.", links: [open] };
  if (what === "risk") {
    if (!onboarding) return { text: "Risk checks aren't part of your plan.", links: [open] };
    if (!rights.insight) return { text: "Risk ratings are only shown to Procurement, approvers and whoever asked for the supplier.", links: [open] };
    const b = s.riskBreakdown as unknown as RiskBreakdown | null;
    if (!b) return { text: `${s.name} hasn't been rated yet.`, links: [open] };
    const top = [...b.domains].sort((x, y) => y.score - x.score).filter(d => d.score >= 25).slice(0, 3);
    return { text: b.knockOut ? `${s.name} is rated critical, because of a confirmed sanctions match.` : `${s.name} is rated ${b.riskLevel.toLowerCase()} risk. ${top.length ? `What counts most: ${top.map(d => `${d.domain.toLowerCase()}${d.rationale[0] ? ` (${d.rationale[0].replace(/[.\s]+$/, "")})` : ""}`).join("; ")}.` : "Nothing on file stands out."}`, links: [open] };
  }
  const missing = onboarding && s.status === "PENDING_APPROVAL" ? (await checklistFor(s.id))?.checklist.missing ?? [] : [];
  const line = `${s.name}: ${supplierHeadline(s, { onboarding, missing: missing.length, toCheck: 0, manage: rights.manage, own: rights.manage ? ownChange(s, me.id) : null }).replace(/^./, c => c.toLowerCase())}`;
  const list = missing.slice(0, 6).map(m => m.label).join(", ");
  return { text: what === "needs" && rights.insight && missing.length ? `${line} Still to come: ${list}${missing.length > 6 ? `, and ${missing.length - 6} more` : ""}.` : line, links: [open] };
}

/** `page.supplier` is the supplier whose page they're on, so "what's still missing?" needs no name. */
export async function look(org: Organization, me: Me, text: string, page: { suppliers?: boolean; supplier?: string | null } = {}): Promise<Found> {
  const buyer = me.role === "PROCUREMENT" || me.role === "ADMIN", buys = hasModule(org, "INTAKE_TO_PO"), what = intentOf(text);
  if (what.kind === "record") {
    const none: Found = { text: `I can't find ${what.ref}, or you don't have access to it.`, links: [] };
    if (what.ref.startsWith("REQ")) {
      const r = await prisma.requisition.findFirst({ where: { organizationId: org.id, requisitionNumber: what.ref }, include: reqInclude });
      return r && buys && canSeeRequisition(r, me, await activeDelegators(me.id)) ? { text: `${r.title}. ${headline(r)}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/requisitions/${r.id}` }] } : none;
    }
    if (what.ref.startsWith("PO")) {
      const o = await prisma.purchaseOrder.findFirst({ where: { organizationId: org.id, poNumber: what.ref, ...orderScopeFor(me) }, include: { supplier: { select: { name: true, status: true } }, createdBy: { select: { name: true } }, requisition: WITH_APPROVAL.requisition, changes: WITH_APPROVAL.changes, lineItems: { select: { itemType: true } } } });
      return o && buys ? { text: `${orderHeadline({ ...o, receipts: [], invoices: [] })}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/purchase-orders/${o.id}` }] } : none;
    }
    const i = buyer && hasModule(org, "INVOICING") ? await prisma.invoice.findFirst({ where: { organizationId: org.id, internalNumber: what.ref }, select: { id: true, status: true, supplier: { select: { name: true } } } }) : null;
    return i ? { text: `${i.supplier?.name ? `From ${i.supplier.name}. ` : ""}${INVOICE_WORDS[i.status] ?? "On file"}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/invoices/${i.id}` }] } : none;
  }
  const asks = supplierIntent(text) ?? (page.suppliers && (what.kind === "unknown" || (what.kind === "mine" && !/\bmy\b/i.test(text))) ? "find" : null);
  if (asks) return lookAtSuppliers(org, me, text, asks, page.supplier ?? null);
  if (!buys) return page.suppliers ? { text: "Ask me about a supplier by name: what they still need to send, how they're rated, or who's waiting for approval.", links: [ADD] } : { text: "Purchase requests aren't part of your plan, so there's nothing for me to look up here.", links: [] };
  switch (what.kind) {
    case "mine": {
      const mine = await prisma.requisition.findMany({ where: { organizationId: org.id, requestorId: me.id, status: { notIn: ["CANCELLED"] } }, include: reqInclude, orderBy: { createdAt: "desc" }, take: 4 });
      return mine.length ? { text: mine.length > 1 ? "Your latest requests:" : "Your latest request:", links: mine.map(r => ({ label: `${r.requisitionNumber}, ${r.title}`, href: `/dashboard/requisitions/${r.id}`, detail: headline(r) })) } : { text: "You haven't raised any requests yet.", links: [NEW] };
    }
    case "approvals": {
      const q = await approvalQueue({ ...me, organizationId: org.id });
      return q.length ? { text: q.length === 1 ? "One request is waiting for you:" : `${q.length} requests are waiting for you:`, links: q.slice(0, 4).map(s => ({ label: `${s.requisition.requisitionNumber}, ${s.requisition.title}`, href: `/dashboard/requisitions/${s.requisition.id}`, detail: `From ${s.requisition.requestor.name}, ${day(s.requisition.submittedAt ?? s.requisition.createdAt)}` })) } : { text: "Nothing is waiting for your approval.", links: [] };
    }
    case "rules": return { text: "It depends on the amount, category and department, following the rules your workspace has set. Describe what you want to buy, and you'll see exactly who approves it before you submit.", links: [NEW, ...(me.role === "ADMIN" ? [{ label: "Approval rules", href: "/dashboard/admin" }] : [])] };
    case "receive": return buyer
      ? { text: "Open the order and record what arrived. Whoever asked for it can also confirm it from the email they get on the delivery date.", links: [{ label: "Purchase orders", href: "/dashboard/purchase-orders" }] }
      : { text: "On the delivery date you get an email with a link to confirm it, no sign-in needed. If something is wrong, use the same link.", links: [{ label: "My requests", href: "/dashboard/requisitions" }] };
    case "invoice": return buyer && hasModule(org, "INVOICING") ? { text: "Each invoice is checked against its order and what was delivered. The ones that don't match are listed first.", links: [{ label: "Invoices", href: "/dashboard/invoices" }] } : { text: "Invoices are handled by Procurement. Suppliers send them against the purchase order number.", links: [] };
    case "buy": return { text: "I can write that up as a request for you.", links: [talk(text)] };
    default: return { text: "I can find a request or order by its number, show what's waiting for you, or start a new request.", links: [{ ...talk(text), label: "Start a request with this" }] };
  }
}
