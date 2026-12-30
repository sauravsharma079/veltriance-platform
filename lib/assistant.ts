import type { Organization } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { activeDelegators } from "@/lib/approval-delegation";
import { approvalQueue } from "@/lib/approval-queue";
import { day } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { INVOICE_WORDS } from "@/lib/order-status";
import { orderHeadline } from "@/lib/order-journey";
import { orderScopeFor } from "@/lib/permissions";
import { canSeeRequisition } from "@/lib/requisition-access";
import { headline } from "@/lib/requisition-journey";

// The small helper on every page. It looks things up rather than guessing, and hands anything to buy to the request
// assistant. No AI: every sentence here is either fixed or read from the record.

export type Found = { text: string; links: { label: string; href: string; detail?: string }[] };
type Me = { id: string; role: string };

const reqInclude = { requestor: { select: { name: true } }, approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } }, purchaseOrders: { select: { id: true, poNumber: true, status: true, expectedDelivery: true, supplier: { select: { name: true, status: true } } }, orderBy: { createdAt: "asc" } } } as const;

/** What a message is about. Pure. */
export function intentOf(text: string): { kind: "record"; ref: string } | { kind: "mine" | "approvals" | "buy" | "supplier" | "receive" | "invoice" | "rules" | "unknown" } {
  const t = text.toLowerCase(), ref = text.toUpperCase().match(/\b(REQ|PO|INV)-?(\d{4})-?(\d{1,9})\b/);
  if (ref) return { kind: "record", ref: `${ref[1]}-${ref[2]}-${ref[3].padStart(5, "0")}` };
  if (/\b(approv\w*|decide|waiting (on|for) me)\b/.test(t) && !/\bmy (request|order)/.test(t)) return { kind: /\b(who|rule|limit|threshold|policy|how)\b/.test(t) ? "rules" : "approvals" };
  if (/\b(where|status|track|progress|happened|happening)\b/.test(t) || /\bmy (requests?|orders?|requisitions?)\b/.test(t)) return { kind: "mine" };
  if (/\b(arrived|received?|delivered|goods receipt)\b/.test(t)) return { kind: "receive" };
  if (/\binvoices?\b/.test(t)) return { kind: "invoice" };
  if (/\b(add|new|onboard|invite|register)\b.*\b(supplier|vendor)\b/.test(t)) return { kind: "supplier" };
  if (/\b(buy|order|purchase|need|want|get|request|quote)\b/.test(t) || /^\s*\d+\s+\w/.test(t)) return { kind: "buy" };
  return { kind: "unknown" };
}
const talk = (text: string) => ({ label: "Start this request", href: `/dashboard/intake?say=${encodeURIComponent(text.slice(0, 1500))}` });
const NEW = { label: "New request", href: "/dashboard/intake" };

export async function look(org: Organization, me: Me, text: string): Promise<Found> {
  const buyer = me.role === "PROCUREMENT" || me.role === "ADMIN", buys = hasModule(org, "INTAKE_TO_PO"), what = intentOf(text);
  if (what.kind === "record") {
    const none: Found = { text: `I can't find ${what.ref}, or you don't have access to it.`, links: [] };
    if (what.ref.startsWith("REQ")) {
      const r = await prisma.requisition.findFirst({ where: { organizationId: org.id, requisitionNumber: what.ref }, include: reqInclude });
      return r && buys && canSeeRequisition(r, me, await activeDelegators(me.id)) ? { text: `${r.title}. ${headline(r)}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/requisitions/${r.id}` }] } : none;
    }
    if (what.ref.startsWith("PO")) {
      const o = await prisma.purchaseOrder.findFirst({ where: { organizationId: org.id, poNumber: what.ref, ...orderScopeFor(me) }, include: { supplier: { select: { name: true, status: true } }, createdBy: { select: { name: true } } } });
      return o && buys ? { text: `${orderHeadline({ ...o, receipts: [], invoices: [] })}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/purchase-orders/${o.id}` }] } : none;
    }
    const i = buyer && hasModule(org, "INVOICING") ? await prisma.invoice.findFirst({ where: { organizationId: org.id, internalNumber: what.ref }, select: { id: true, status: true, supplier: { select: { name: true } } } }) : null;
    return i ? { text: `${i.supplier?.name ? `From ${i.supplier.name}. ` : ""}${INVOICE_WORDS[i.status] ?? "On file"}.`, links: [{ label: `Open ${what.ref}`, href: `/dashboard/invoices/${i.id}` }] } : none;
  }
  if (!buys) return { text: "Purchase requests aren't part of your plan, so there's nothing for me to look up here.", links: [] };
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
    case "supplier": return { text: "If you want to buy from them, just name them in your request and they're set up as part of it. You can also add a supplier on their own.", links: [NEW, { label: "Add a supplier", href: "/dashboard/suppliers/new" }] };
    case "receive": return buyer
      ? { text: "Open the order and record what arrived. Whoever asked for it can also confirm it from the email they get on the delivery date.", links: [{ label: "Purchase orders", href: "/dashboard/purchase-orders" }] }
      : { text: "On the delivery date you get an email with a link to confirm it, no sign-in needed. If something is wrong, use the same link.", links: [{ label: "My requests", href: "/dashboard/requisitions" }] };
    case "invoice": return buyer && hasModule(org, "INVOICING") ? { text: "Each invoice is checked against its order and what was delivered. The ones that don't match are listed first.", links: [{ label: "Invoices", href: "/dashboard/invoices" }] } : { text: "Invoices are handled by Procurement. Suppliers send them against the purchase order number.", links: [] };
    case "buy": return { text: "I can write that up as a request for you.", links: [talk(text)] };
    default: return { text: "I can find a request or order by its number, show what's waiting for you, or start a new request.", links: [{ ...talk(text), label: "Start a request with this" }] };
  }
}
