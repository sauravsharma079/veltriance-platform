import type { LicenseModule, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { approvalQueue } from "@/lib/approval-queue";
import { changeApprovers } from "@/lib/order-change";
import { getAgent } from "@/lib/agents/registry";

// Everything on the home screen, from live records: what needs this person, where each purchase stands,
// and what the platform did without anyone. Nothing here is estimated or filled in.

const DAY = 86_400_000;
const IN_APPROVAL = ["SUBMITTED", "MANAGER_APPROVAL", "DIRECTOR_APPROVAL", "PROCUREMENT_REVIEW", "FINANCE_APPROVAL"] as const;
/** The names automatic work is recorded under in the audit trail. */
const AUTOMATIC = ["Policy engine", "Auto-match", "Orchestrator", "Veltriance (auto-sent on approval)"];

export type NeedsYou = { id: string; action: string; title: string; detail: string; href: string; since: Date; amount?: number; currency?: string };
export type Stage = { key: string; label: string; count: number; value: number; oldest: Date | null; href: string };
export type Handled = { id: string; text: string; href: string | null; at: Date };
export type Spend = { quarter: { name: string; value: number }[]; quarterTotal: number; months: { label: string; value: number }[]; change: number | null };
export type Today = { needs: NeedsYou[]; stages: Stage[]; handled: { items: Handled[]; count: number } | null; spend: Spend; currency: string; otherCurrencies: number };

type Order = { totalAmount: number; createdAt: Date; category: string | null };

/** The currency most records use. Amounts in others are left out of totals rather than added as if equal. */
export function mainCurrency(list: string[]): string {
  const n = new Map<string, number>();
  for (const c of list) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "INR";
}

/** Order value: this quarter by category, the last six months, and month-to-date against the same days last month. */
export function spendSummary(orders: Order[], now = new Date()): Spend {
  const y = now.getFullYear(), m = now.getMonth();
  const sum = (from: Date, to: Date) => orders.reduce((s, o) => (o.createdAt >= from && o.createdAt < to ? s + o.totalAmount : s), 0);

  const byCategory = new Map<string, number>();
  const quarterStart = new Date(y, m - (m % 3), 1);
  for (const o of orders) if (o.createdAt >= quarterStart && o.createdAt <= now) { const k = o.category || "No category"; byCategory.set(k, (byCategory.get(k) ?? 0) + o.totalAmount); }
  const sorted = [...byCategory].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  const quarter = sorted.length > 6 ? [...sorted.slice(0, 5), { name: `${sorted.length - 5} others`, value: sorted.slice(5).reduce((s, c) => s + c.value, 0) }] : sorted;

  const months = Array.from({ length: 6 }, (_, i) => { const from = new Date(y, m - 5 + i, 1); return { label: from.toLocaleString("en-GB", { month: "short" }), value: sum(from, new Date(y, m - 4 + i, 1)) }; });

  const thisStart = new Date(y, m, 1), lastStart = new Date(y, m - 1, 1);
  // Clamped so that 31 March compares with all of February rather than spilling into March.
  const before = sum(lastStart, new Date(Math.min(lastStart.getTime() + (now.getTime() - thisStart.getTime()), thisStart.getTime())));
  const change = before > 0 ? Math.round(((sum(thisStart, new Date(now.getTime() + 1)) - before) / before) * 100) : null;
  return { quarter, quarterTotal: sorted.reduce((s, c) => s + c.value, 0), months, change };
}

export async function getToday(user: { id: string; role: string; organizationId: string }, modules: LicenseModule[], now = new Date()): Promise<Today> {
  const org = user.organizationId;
  const buyer = user.role === "PROCUREMENT" || user.role === "ADMIN";
  const has = (m: LicenseModule) => modules.includes(m);
  const when = <T,>(on: boolean, q: () => Promise<T[]>): Promise<T[]> => (on ? q() : Promise.resolve([]));

  // Same visibility rules as the requisition and purchase order lists.
  const reqScope: Prisma.RequisitionWhereInput = { organizationId: org, ...(!buyer && { requestorId: user.id }) };
  const poScope: Prisma.PurchaseOrderWhereInput = { organizationId: org, ...(user.role === "REQUESTOR" && { OR: [{ createdById: user.id }, { requisition: { requestorId: user.id } }] }) };
  const ownPo: Prisma.PurchaseOrderWhereInput = buyer ? {} : { OR: [{ createdById: user.id }, { requisition: { requestorId: user.id } }] };
  const since = new Date(now.getFullYear(), now.getMonth() - 5, 1);

  const [approvals, drafts, agentActions, contracts, invoices, vendors, noSupplier, late, evaluations, findings, exceptions, changes, openReqs, openPos, openInvoices, orders] = await Promise.all([
    approvalQueue(user),
    prisma.requisition.findMany({ where: { organizationId: org, requestorId: user.id, status: "DRAFT" }, orderBy: { createdAt: "asc" }, take: 20 }),
    when(buyer && has("AGENTS"), () => prisma.agentAction.findMany({ where: { organizationId: org, status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 50 })),
    when(user.role !== "REQUESTOR" && has("CONTRACTS"), () => prisma.contract.findMany({ where: { organizationId: org, status: "PENDING_APPROVAL", ownerId: { not: user.id }, OR: [{ approverId: user.id }, { approverId: null }] }, orderBy: { updatedAt: "asc" }, take: 50 })),
    when(buyer && has("INVOICING"), () => prisma.invoice.findMany({ where: { organizationId: org, OR: [{ status: "EXCEPTION" }, { status: "MATCHED", OR: [{ createdById: { not: user.id } }, { source: "SUPPLIER" }] }] }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 })),
    when(buyer, () => prisma.supplier.findMany({ where: { organizationId: org, status: "PENDING_APPROVAL", portalSubmittedAt: { not: null } }, orderBy: { portalSubmittedAt: "asc" }, take: 50 })),
    when(buyer, () => prisma.purchaseOrder.findMany({ where: { organizationId: org, status: "DRAFT" }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 })),
    prisma.purchaseOrder.findMany({ where: { organizationId: org, ...ownPo, status: { in: ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] }, expectedDelivery: { lt: new Date(now.getTime() - DAY) } }, include: { supplier: { select: { name: true } } }, orderBy: { expectedDelivery: "asc" }, take: 50 }),
    when(buyer && has("SOURCING"), () => prisma.sourcingEvent.findMany({ where: { organizationId: org, status: "EVALUATION" }, orderBy: { updatedAt: "asc" }, take: 50 })),
    when(buyer && has("SUPPLIER_RISK"), () => prisma.riskFinding.findMany({ where: { organizationId: org, status: { not: "CLOSED" }, dueDate: { lt: now } }, include: { supplier: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: 50 })),
    when(buyer && has("SUPPLIER_RISK"), () => prisma.riskException.findMany({ where: { organizationId: org, status: "PENDING", requestedById: { not: user.id } }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 })),
    when(user.role !== "REQUESTOR", () => orderChangesFor(user)),
    prisma.requisition.findMany({ where: { ...reqScope, OR: [{ status: { in: [...IN_APPROVAL] } }, { status: "APPROVED", purchaseOrders: { none: {} } }] }, select: { status: true, requireSourcing: true, sourcingEventId: true, totalAmount: true, currency: true, submittedAt: true, createdAt: true } }),
    prisma.purchaseOrder.findMany({ where: { ...poScope, status: { in: ["DRAFT", "SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] } }, select: { status: true, totalAmount: true, currency: true, createdAt: true, issuedAt: true } }),
    when(buyer && has("INVOICING"), () => prisma.invoice.findMany({ where: { organizationId: org, status: { in: ["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"] } }, select: { totalAmount: true, currency: true, createdAt: true } })),
    prisma.purchaseOrder.findMany({ where: { ...poScope, status: { notIn: ["DRAFT", "CANCELLED"] }, createdAt: { gte: since } }, select: { totalAmount: true, currency: true, createdAt: true, requisition: { select: { category: true } }, supplier: { select: { category: true } } } }),
  ]);

  const needs: NeedsYou[] = [
    ...approvals.map(s => ({ id: `ap-${s.id}`, action: "Approve", title: s.requisition.title, detail: `${s.requisition.requisitionNumber} from ${s.requisition.requestor.name}${s.requisition.policyException ? ", flagged as an exception" : ""}`, href: `/dashboard/requisitions/${s.requisitionId}`, since: s.requisition.submittedAt ?? s.createdAt, amount: Number(s.requisition.totalAmount), currency: s.requisition.currency })),
    ...drafts.map(r => ({ id: `dr-${r.id}`, action: "Submit", title: r.title, detail: `${r.requisitionNumber} is still a draft`, href: `/dashboard/requisitions/${r.id}`, since: r.createdAt, amount: Number(r.totalAmount), currency: r.currency })),
    ...agentActions.map(a => ({ id: `ag-${a.id}`, action: "Decide", title: a.rationale || a.tool.replace(/_/g, " "), detail: `Proposed by ${getAgent(a.agentKey)?.title ?? "an agent"}`, href: "/dashboard/agents", since: a.createdAt })),
    ...contracts.map(c => ({ id: `co-${c.id}`, action: "Approve", title: c.title, detail: `Contract ${c.contractNumber}`, href: `/dashboard/contracts/${c.id}`, since: c.updatedAt })),
    ...invoices.map(i => ({ id: `in-${i.id}`, action: i.status === "EXCEPTION" ? "Resolve" : "Approve", title: `Invoice ${i.invoiceNumber} from ${i.supplier.name}`, detail: i.status === "EXCEPTION" ? "Doesn't match the order or the delivery" : "Matches the order and the delivery", href: `/dashboard/invoices/${i.id}`, since: i.createdAt, amount: Number(i.totalAmount), currency: i.currency })),
    ...vendors.map(v => ({ id: `ve-${v.id}`, action: "Review", title: v.name, detail: "New supplier has finished onboarding", href: `/dashboard/suppliers/${v.id}`, since: v.portalSubmittedAt ?? v.createdAt })),
    ...noSupplier.map(p => ({ id: `po-${p.id}`, action: p.supplier ? "Send" : "Assign", title: p.supplier ? `${p.poNumber} to ${p.supplier.name}` : `${p.poNumber} has no supplier`, detail: p.supplier ? "Order is ready but hasn't been sent" : "Choose who to buy from", href: `/dashboard/purchase-orders/${p.id}`, since: p.createdAt, amount: Number(p.totalAmount), currency: p.currency })),
    ...late.map(p => ({ id: `la-${p.id}`, action: "Chase", title: `${p.poNumber}${p.supplier ? ` from ${p.supplier.name}` : ""}`, detail: "Delivery is overdue", href: `/dashboard/purchase-orders/${p.id}`, since: p.expectedDelivery!, amount: Number(p.totalAmount), currency: p.currency })),
    ...evaluations.map(e => ({ id: `ev-${e.id}`, action: "Award", title: e.title, detail: `Bidding on ${e.eventNumber} has closed`, href: `/dashboard/sourcing/${e.id}`, since: e.updatedAt })),
    ...findings.map(f => ({ id: `fi-${f.id}`, action: "Resolve", title: f.description, detail: `Overdue risk finding on ${f.supplier.name}`, href: `/dashboard/suppliers/${f.supplierId}`, since: f.dueDate! })),
    ...changes.map(c => ({ id: `ch-${c.id}`, action: "Approve", title: `Bigger order: ${c.purchaseOrder.poNumber}${c.purchaseOrder.supplier ? ` from ${c.purchaseOrder.supplier.name}` : ""}`, detail: `${c.requestedBy.name} wants to raise the total`, href: `/dashboard/purchase-orders/${c.purchaseOrderId}`, since: c.createdAt, amount: Number(c.totalAfter), currency: c.purchaseOrder.currency })),
    ...exceptions.map(x => ({ id: `ex-${x.id}`, action: "Decide", title: x.justification, detail: `Risk exception requested for ${x.supplier.name}`, href: `/dashboard/suppliers/${x.supplierId}`, since: x.createdAt })),
  ].sort((a, b) => a.since.getTime() - b.since.getTime());

  const all = [...openReqs, ...openPos, ...openInvoices, ...orders];
  const currency = mainCurrency(all.map(r => r.currency));
  const stage = (key: string, label: string, href: string, rows: { totalAmount: unknown; currency: string; at: Date }[]): Stage => ({
    key, label, href, count: rows.length,
    value: rows.reduce((s, r) => (r.currency === currency ? s + Number(r.totalAmount) : s), 0),
    oldest: rows.length ? new Date(Math.min(...rows.map(r => r.at.getTime()))) : null,
  });
  const reqAt = openReqs.map(r => ({ ...r, at: r.submittedAt ?? r.createdAt }));
  const poAt = openPos.map(p => ({ ...p, at: p.issuedAt ?? p.createdAt }));
  const quoting = (r: { requireSourcing: boolean; sourcingEventId: string | null }) => r.requireSourcing || !!r.sourcingEventId;
  const stages = [
    stage("approval", "In approval", "/dashboard/requisitions", reqAt.filter(r => r.status !== "APPROVED")),
    stage("quotes", "Out for quotes", buyer && has("SOURCING") ? "/dashboard/sourcing" : "/dashboard/requisitions", reqAt.filter(r => r.status === "APPROVED" && quoting(r))),
    stage("order", "Ready to order", buyer ? "/dashboard/purchase-orders" : "/dashboard/requisitions", [...reqAt.filter(r => r.status === "APPROVED" && !quoting(r)), ...poAt.filter(p => p.status === "DRAFT")]),
    stage("delivery", "Awaiting delivery", buyer ? "/dashboard/purchase-orders" : "/dashboard/requisitions", poAt.filter(p => p.status !== "DRAFT")),
    ...(buyer && has("INVOICING") ? [stage("invoice", "Invoices to pay", "/dashboard/invoices", openInvoices.map(i => ({ ...i, at: i.createdAt })))] : []),
  ];

  return {
    needs, stages, currency, otherCurrencies: all.filter(r => r.currency !== currency).length,
    handled: buyer ? await handledAutomatically(org, now) : null,
    spend: spendSummary(orders.filter(o => o.currency === currency).map(o => ({ totalAmount: Number(o.totalAmount), createdAt: o.createdAt, category: o.requisition?.category ?? o.supplier?.category ?? null })), now),
  };
}

/** Order increases this person may approve. */
export async function orderChangesFor(user: { id: string; organizationId: string }) {
  const pending = await prisma.orderChange.findMany({ where: { organizationId: user.organizationId, status: "PENDING" }, include: { purchaseOrder: { select: { poNumber: true, currency: true, supplier: { select: { name: true } } } }, requestedBy: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 });
  const mine = await Promise.all(pending.map(async c => (await changeApprovers(c)).people.some(p => p.id === user.id)));
  return pending.filter((_, i) => mine[i]);
}

/** What the platform finished in the last seven days with nobody involved, read back from the audit trail. */
async function handledAutomatically(organizationId: string, now: Date): Promise<{ items: Handled[]; count: number }> {
  const from = new Date(now.getTime() - 7 * DAY);
  const logWhere: Prisma.IntegrationLogWhereInput = { integration: { organizationId, key: "audit_log" }, createdAt: { gte: from }, OR: AUTOMATIC.map(name => ({ meta: { path: ["userName"], equals: name } })) };
  const actionWhere: Prisma.AgentActionWhereInput = { organizationId, status: "EXECUTED", decidedById: null, createdAt: { gte: from } };
  const [logs, logCount, actions, actionCount] = await Promise.all([
    prisma.integrationLog.findMany({ where: logWhere, orderBy: { createdAt: "desc" }, take: 8 }), prisma.integrationLog.count({ where: logWhere }),
    prisma.agentAction.findMany({ where: actionWhere, orderBy: { createdAt: "desc" }, take: 8 }), prisma.agentAction.count({ where: actionWhere }),
  ]);
  const items = [
    ...logs.map(l => {
      const m = (l.meta ?? {}) as { userName?: string; entityId?: string; entityLabel?: string };
      const label = m.entityLabel ?? "";
      const [text, path] = m.userName === "Policy engine" ? [`Approved ${label} under your policy rules`, "requisitions"]
        : m.userName === "Auto-match" ? [`Cleared invoice ${label} for payment after it matched`, "invoices"]
        : m.userName === "Orchestrator" ? [`Asked suppliers to quote on ${label}`, "sourcing"]
        : [`Sent ${label} to the supplier`, "purchase-orders"];
      return { id: l.id, text, href: m.entityId ? `/dashboard/${path}/${m.entityId}` : null, at: l.createdAt };
    }),
    ...actions.map(a => ({ id: a.id, text: `${getAgent(a.agentKey)?.title ?? "An agent"}: ${a.rationale || a.tool.replace(/_/g, " ")}`, href: "/dashboard/agents", at: a.createdAt })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 6);
  return { items, count: logCount + actionCount };
}
