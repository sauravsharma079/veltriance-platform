import { PART_QUOTED, partQuoted } from "@/lib/part-quotes";
import { Prisma, type LicenseModule } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { approvalQueue } from "@/lib/approval-queue";
import { changeApprovers } from "@/lib/order-change";
import { approvalOf, hasNoPrice, WITH_APPROVAL } from "@/lib/order-approval";
import { describeAction } from "@/lib/agents/describe";
import { pendingActions } from "@/lib/agents/runtime";
import { getAgent } from "@/lib/agents/registry";
import { askedAt, firstOf, SETTING_UP, settingUp } from "@/lib/before-approval";
import { budgetsWithUsage } from "@/lib/budget";
import { ownAnswers } from "@/lib/tprm/assess";
import { convert, ratesNote, roughly, showIn } from "@/lib/rates";
import { priceNow, WITH_PRICE } from "@/lib/request-amount";
import { approvalTime, monthly, monthToDate, periodStart, shares, standsOut, type Fact, type Month, type Period, type Share } from "@/lib/dashboard-numbers";

// Everything on the home screen, from live records: what needs this person, where each purchase stands,
// and what the platform did without anyone. Nothing here is estimated or filled in.

const DAY = 86_400_000;
const IN_APPROVAL = ["SUBMITTED", "MANAGER_APPROVAL", "DIRECTOR_APPROVAL", "PROCUREMENT_REVIEW", "FINANCE_APPROVAL"] as const;
/** The names automatic work is recorded under in the audit trail, including the one used before the product was renamed. */
const AUTOMATIC = ["Policy engine", "Auto-match", "Orchestrator", "Ocriwa (auto-sent on approval)", "Veltriance (auto-sent on approval)"];

export type NeedsYou = { id: string; action: string; title: string; detail: string; href: string; since: Date; amount?: number; currency?: string };
export type Stage = { key: string; label: string; count: number; value: number; oldest: Date | null; href: string };
export type Handled = { id: string; text: string; href: string | null; at: Date };
export type Today = { needs: NeedsYou[]; stages: Stage[]; handled: { items: Handled[]; count: number } | null; currency: string; /** How other currencies were added in, when there were any. */ note: string | null;
  figures: Figures; months: Month[]; categories: Share[]; suppliers: Share[]; orderedTotal: number; budgets: { id: string; name: string; pct: number; committed: number; amount: number; currency: string; warnPct: number }[]; facts: Fact[];
  /** Set only while the workspace has no purchases at all: what is still to be done before the first one. */
  setup: { suppliers: number; rules: number; people: number } | null;
};
export type Figures = {
  waiting: { value: number; count: number; oldest: Date | null };
  ordered: { value: number; before: number; change: number | null };
  approval: { days: number | null; before: number | null; count: number };
  /** Null when this person has no part in paying invoices; they see what is on its way instead. */
  toPay: { value: number; count: number; overdue: number } | null;
  arriving: { value: number; count: number; late: number };
};

/** The currency most records use: what a new request, budget or contract starts in. */
export function mainCurrency(list: string[], none = "USD"): string {
  const n = new Map<string, number>();
  for (const c of list) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? none;
}

export async function getToday(user: { id: string; role: string; organizationId: string }, modules: LicenseModule[], period: Period = 6, now = new Date()): Promise<Today> {
  const org = user.organizationId;
  const buyer = user.role === "PROCUREMENT" || user.role === "ADMIN";
  const has = (m: LicenseModule) => modules.includes(m), tprm = has("TPRM") && has("SUPPLIER_RISK"), riskAt = (id: string) => (tprm ? `/risk/${id}?tab=problems` : `/suppliers/${id}`);
  const when = <T,>(on: boolean, q: () => Promise<T[]>): Promise<T[]> => (on ? q() : Promise.resolve([]));

  // The buying team sees the whole workspace. Everyone else sees figures for their own purchases, throughout.
  const reqScope: Prisma.RequisitionWhereInput = { organizationId: org, ...(!buyer && { requestorId: user.id }) };
  const ownPo: Prisma.PurchaseOrderWhereInput = buyer ? {} : { OR: [{ createdById: user.id }, { requisition: { requestorId: user.id } }] };
  const poScope: Prisma.PurchaseOrderWhereInput = { organizationId: org, ...ownPo };
  // At least two months, for the comparison with last month.
  const from = periodStart(period, now);

  const [approvals, drafts, agentActions, contracts, invoices, vendors, lists, noSupplier, late, evaluations, findings, exceptions, changes, openReqs, openPos, openInvoices, orders, askedFor, decided, budgets, ending, assessed, accounts, { currency, rates }] = await Promise.all([
    approvalQueue(user),
    prisma.requisition.findMany({ where: { organizationId: org, requestorId: user.id, status: "DRAFT" }, orderBy: { createdAt: "asc" }, take: 20 }),
    when(buyer && has("AGENTS"), () => pendingActions(org, getAgent)),
    when(user.role !== "REQUESTOR" && has("CONTRACTS"), () => contractsFor(user)),
    when(buyer && has("INVOICING"), () => prisma.invoice.findMany({ where: { organizationId: org, OR: [{ status: "EXCEPTION" }, { status: "MATCHED", OR: [{ createdById: { not: user.id } }, { source: "SUPPLIER" }] }] }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 })),
    when(buyer, () => prisma.supplier.findMany({ where: { organizationId: org, status: "PENDING_APPROVAL", OR: [{ portalSubmittedAt: { not: null } }, { portalInvitedAt: null, requisitionLines: { some: { requisition: SETTING_UP } } }] }, orderBy: { portalSubmittedAt: "asc" }, take: 50 })),
    when(buyer, () => prisma.supplierUpload.findMany({ where: { organizationId: org, status: "WAITING", uploadedById: { not: user.id } }, orderBy: { createdAt: "asc" }, take: 20, select: { id: true, count: true, uploadedByName: true, createdAt: true } })),
    when(buyer, () => prisma.purchaseOrder.findMany({ where: { organizationId: org, status: "DRAFT", changes: { none: { status: "PENDING" } }, OR: [{ requisitionId: null }, { requisition: { status: { notIn: [...IN_APPROVAL] } } }] }, select: { id: true, poNumber: true, createdAt: true, supplier: { select: { name: true } }, ...WITH_APPROVAL }, orderBy: { createdAt: "asc" }, take: 50 })),
    prisma.purchaseOrder.findMany({ where: { organizationId: org, ...ownPo, status: { in: ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] }, expectedDelivery: { lt: new Date(now.getTime() - DAY) } }, include: { supplier: { select: { name: true } } }, orderBy: { expectedDelivery: "asc" }, take: 50 }),
    when(buyer && has("SOURCING"), () => prisma.sourcingEvent.findMany({ where: { organizationId: org, status: "EVALUATION" }, orderBy: { updatedAt: "asc" }, take: 50 })),
    when(buyer && has("SUPPLIER_RISK"), () => prisma.riskFinding.findMany({ where: { organizationId: org, status: { not: "CLOSED" }, dueDate: { lt: now } }, include: { supplier: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: 50 })),
    when(buyer && has("SUPPLIER_RISK"), () => prisma.riskException.findMany({ where: { organizationId: org, status: "PENDING", requestedById: { not: user.id } }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 })),
    when(user.role !== "REQUESTOR", () => orderChangesFor(user)),
    prisma.requisition.findMany({ where: { ...reqScope, OR: [{ status: { in: [...IN_APPROVAL] } }, { status: "APPROVED", purchaseOrders: { none: {} } }, { status: "APPROVED", customFieldAnswers: { path: [PART_QUOTED], not: Prisma.AnyNull } }] }, select: { status: true, customFieldAnswers: true, _count: { select: { purchaseOrders: true } }, requireSourcing: true, sourcingEventId: true, totalAmount: true, currency: true, submittedAt: true, createdAt: true } }),
    prisma.purchaseOrder.findMany({ where: { ...poScope, status: { in: ["DRAFT", "SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] } }, select: { status: true, createdAt: true, issuedAt: true, expectedDelivery: true, ...WITH_APPROVAL } }),
    when(buyer && has("INVOICING"), () => prisma.invoice.findMany({ where: { organizationId: org, status: { in: ["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"] } }, select: { status: true, dueDate: true, totalAmount: true, currency: true, createdAt: true } })),
    prisma.purchaseOrder.findMany({ where: { ...poScope, status: { notIn: ["DRAFT", "CANCELLED"] }, createdAt: { gte: from } }, select: { totalAmount: true, currency: true, createdAt: true, requisition: { select: { category: true } }, supplier: { select: { id: true, name: true, category: true } } } }),
    prisma.requisition.findMany({ where: { ...reqScope, status: { notIn: ["DRAFT", "CANCELLED"] }, OR: [{ submittedAt: { gte: from } }, { submittedAt: null, createdAt: { gte: from } }] }, select: { ...WITH_PRICE, submittedAt: true, createdAt: true } }),
    prisma.requisition.findMany({ where: { ...reqScope, status: { in: ["APPROVED", "PO_CREATED"] }, submittedAt: { not: null }, approvalSteps: { some: { status: "APPROVED", decidedAt: { gte: new Date(now.getTime() - 180 * DAY) } } } }, select: { submittedAt: true, customFieldAnswers: true, approvalSteps: { where: { status: "APPROVED", decidedAt: { not: null } }, select: { decidedAt: true } } } }),
    when(buyer, () => budgetsWithUsage(org)),
    when(buyer && has("CONTRACTS"), () => prisma.contract.findMany({ where: { organizationId: org, status: "ACTIVE", endDate: { gte: now, lte: new Date(now.getTime() + 60 * DAY) } }, select: { title: true, endDate: true }, orderBy: { endDate: "asc" } })),
    when(buyer && tprm, () => prisma.riskAssessment.findMany({ where: { organizationId: org, status: "SUBMITTED" }, orderBy: { submittedAt: "asc" }, take: 50, select: { id: true, supplierId: true, exposure: true, answeredById: true, submittedAt: true, createdAt: true, supplier: { select: { name: true } } } })),
    when(buyer, () => prisma.siteBankAccount.findMany({ where: { organizationId: org, status: "WAITING", enteredById: { not: user.id }, site: { supplier: { status: "ACTIVE" } } }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, supplierId: true, enteredByName: true, createdAt: true, site: { select: { name: true, supplier: { select: { name: true } } } } } })),
    showIn(org),
  ]);

  // Where an agent has the decision ready, that one entry is enough.
  const proposed = new Set(agentActions.flatMap(a => { const i = a.input as { eventId?: string; invoiceId?: string }; return a.tool === "award_bid" ? [i.eventId] : a.tool === "return_invoice" ? [i.invoiceId] : []; }));
  const needs: NeedsYou[] = [
    ...approvals.map(s => ({ id: `ap-${s.id}`, action: "Approve", title: s.requisition.title, detail: `${s.requisition.requisitionNumber} from ${s.requisition.requestor.name}${s.requisition.policyException ? ", flagged as an exception" : ""}`, href: `/requisitions/${s.requisitionId}`, since: askedAt(s.requisition) ?? s.createdAt, amount: Number(s.requisition.totalAmount), currency: s.requisition.currency })),
    ...drafts.map(r => ({ id: `dr-${r.id}`, action: "Submit", title: r.title, detail: `${r.requisitionNumber} is still a draft`, href: `/requisitions/${r.id}`, since: r.createdAt, amount: Number(r.totalAmount), currency: r.currency })),
    ...agentActions.map(a => ({ id: `ag-${a.id}`, action: "Decide", title: describeAction(a).title, detail: `Proposed by ${getAgent(a.agentKey)?.title ?? "an agent"}`, href: "/agents", since: a.createdAt })),
    ...contracts.map(c => ({ id: `co-${c.id}`, action: "Approve", title: c.title, detail: `Contract ${c.contractNumber}`, href: `/contracts/${c.id}`, since: c.updatedAt })),
    ...invoices.filter(i => !proposed.has(i.id)).map(i => ({ id: `in-${i.id}`, action: i.status === "EXCEPTION" ? "Resolve" : "Approve", title: `Invoice ${i.invoiceNumber} from ${i.supplier.name}`, detail: i.status === "EXCEPTION" ? "Doesn't match the order or the delivery" : "Matches the order and the delivery", href: `/invoices/${i.id}`, since: i.createdAt, amount: Number(i.totalAmount), currency: i.currency })),
    ...vendors.map(v => ({ id: `ve-${v.id}`, action: v.portalSubmittedAt ? "Review" : "Invite", title: v.name, detail: v.portalSubmittedAt ? "New supplier has finished onboarding" : "A request waits for this new supplier to be onboarded", href: `/suppliers/${v.id}`, since: v.portalSubmittedAt ?? v.createdAt })),
    ...lists.map(u => ({ id: `su-${u.id}`, action: "Approve", title: `${u.count} supplier${u.count === 1 ? "" : "s"} from ${u.uploadedByName}`, detail: "An uploaded list of suppliers you already work with", href: `/suppliers/upload/${u.id}`, since: u.createdAt })),
    ...noSupplier.map(p => ({ id: `po-${p.id}`, action: !p.supplier ? "Assign" : approvalOf(p) !== "given" ? "Submit" : hasNoPrice(p) ? "Add price" : "Send", title: p.supplier ? `${p.poNumber} to ${p.supplier.name}` : `${p.poNumber} has no supplier`, detail: p.supplier ? (approvalOf(p) !== "given" ? "Needs approval before it can be sent" : hasNoPrice(p) ? "Needs a price before it can be sent" : "Order is ready but hasn't been sent") : "Choose who to buy from", href: `/purchase-orders/${p.id}`, since: p.createdAt, amount: Number(p.totalAmount), currency: p.currency })),
    ...late.map(p => ({ id: `la-${p.id}`, action: "Chase", title: `${p.poNumber}${p.supplier ? ` from ${p.supplier.name}` : ""}`, detail: "Delivery is overdue", href: `/purchase-orders/${p.id}`, since: p.expectedDelivery!, amount: Number(p.totalAmount), currency: p.currency })),
    ...evaluations.filter(e => !proposed.has(e.id)).map(e => ({ id: `ev-${e.id}`, action: "Award", title: e.title, detail: `Bidding on ${e.eventNumber} has closed`, href: `/sourcing/${e.id}`, since: e.updatedAt })),
    ...findings.map(f => ({ id: `fi-${f.id}`, action: "Resolve", title: f.description, detail: `A risk problem past its date at ${f.supplier.name}`, href: riskAt(f.supplierId), since: f.dueDate! })),
    ...assessed.filter(a => !ownAnswers(a, user.id)).map(a => ({ id: `as-${a.id}`, action: "Review", title: a.supplier.name, detail: "Their risk answers are in", href: `/risk/${a.supplierId}?tab=assessment`, since: a.submittedAt ?? a.createdAt })),
    ...accounts.map(a => ({ id: `ba-${a.id}`, action: "Approve", title: `New bank account for ${a.site.supplier.name}, ${a.site.name}`, detail: `Entered by ${a.enteredByName ?? "the supplier"}. Nothing is paid into it until someone checks it`, href: `/suppliers/${a.supplierId}?tab=sites`, since: a.createdAt })),
    ...changes.map(c => ({ id: `ch-${c.id}`, action: "Approve", ...changeWords(c), href: `/purchase-orders/${c.purchaseOrderId}`, since: c.createdAt, amount: Number(c.totalAfter), currency: c.purchaseOrder.currency })),
    ...exceptions.map(x => ({ id: `ex-${x.id}`, action: "Decide", title: x.justification, detail: `Someone asks to accept this risk at ${x.supplier.name}`, href: riskAt(x.supplierId), since: x.createdAt })),
  ].sort((a, b) => a.since.getTime() - b.since.getTime());

  // Asked for without a price, a request counts at what its order came to. Otherwise the month would show orders nobody requested.
  const asked = askedFor.map(r => ({ ...r, ...(Number(r.totalAmount) <= 0 && (p => ({ totalAmount: p.amount, currency: p.currency }))(priceNow(r))) }));
  const all = [...openReqs, ...openPos, ...openInvoices, ...orders, ...asked];
  // Everything here is shown in the one currency the workspace reports in. What it can't convert is counted, without a value.
  const inMain = (r: { totalAmount: unknown; currency: string }) => convert(Number(r.totalAmount), r.currency, currency, rates);
  const stage = (key: string, label: string, href: string, rows: { totalAmount: unknown; currency: string; at: Date }[]): Stage => ({
    key, label, href, count: rows.length,
    value: rows.reduce((s, r) => s + (inMain(r) ?? 0), 0),
    oldest: rows.length ? new Date(Math.min(...rows.map(r => r.at.getTime()))) : null,
  });
  // What was settled on a part-quoted request is an order already, and counted as one.
  const reqAt = openReqs.map(r => ({ ...r, totalAmount: r.status === "APPROVED" && r._count.purchaseOrders > 0 ? partQuoted(r.customFieldAnswers) ?? r.totalAmount : r.totalAmount, at: (settingUp(r) ? r.submittedAt : askedAt(r)) ?? r.createdAt }));
  const poAt = openPos.map(p => ({ ...p, at: p.issuedAt ?? p.createdAt }));
  // Older requests were approved first and went out for quotes afterwards.
  const quoting = (r: (typeof reqAt)[number]) => !firstOf(r.customFieldAnswers) && (r.requireSourcing || !!r.sourcingEventId), deciding = reqAt.filter(r => r.status !== "APPROVED" && !settingUp(r));
  const stages = [
    stage("quotes", "Quotes and onboarding", "/requisitions?view=before", reqAt.filter(r => settingUp(r) || (r.status === "APPROVED" && quoting(r)))),
    stage("approval", "In approval", "/requisitions?view=approval", [...deciding, ...poAt.filter(p => p.status === "DRAFT" && p.changes.length > 0)]),
    stage("order", "Ready to order", buyer ? "/purchase-orders" : "/requisitions", [...reqAt.filter(r => r.status === "APPROVED" && !quoting(r)), ...poAt.filter(p => p.status === "DRAFT" && approvalOf(p) !== "waiting")]),
    stage("delivery", "Awaiting delivery", buyer ? "/purchase-orders" : "/requisitions", poAt.filter(p => p.status !== "DRAFT")),
    ...(buyer && has("INVOICING") ? [stage("invoice", "Invoices to pay", "/invoices", openInvoices.map(i => ({ ...i, at: i.createdAt })))] : []),
  ];

  const mine = <T extends { currency: string; totalAmount: unknown }>(rows: T[]) => rows.flatMap(r => { const amount = inMain(r); return amount === null ? [] : [{ ...r, amount }]; });
  const placed = mine(orders).map(o => ({ ...o, at: o.createdAt }));
  const inPeriod = placed.filter(o => o.at >= periodStart(period, now));
  const lateOrders = mine(openPos).filter(p => p.status !== "DRAFT" && p.expectedDelivery && p.expectedDelivery < new Date(now.getTime() - DAY)).map(p => ({ amount: p.amount, dueAt: p.expectedDelivery! }));
  const payable = mine(openInvoices.filter(i => i.status === "APPROVED")).map(i => ({ ...i, at: i.createdAt }));
  const overdue = payable.filter(i => i.dueDate && i.dueDate < now);
  const live = budgets.filter(b => b.active && b.startDate <= now && b.endDate >= now).sort((a, b) => b.pct - a.pct);
  const links = { requests: "/requisitions", orders: buyer ? "/purchase-orders" : "/requisitions" };
  const by = (key: string) => stages.find(s => s.key === key)!;

  const [handled, setup] = await Promise.all([
    buyer ? handledAutomatically(org, now) : null,
    buyer && all.length === 0 ? Promise.all([prisma.supplier.count({ where: { organizationId: org } }), prisma.approvalRule.count({ where: { organizationId: org } }), prisma.user.count({ where: { organizationId: org } })]).then(([suppliers, rules, people]) => ({ suppliers, rules, people })) : null,
  ]);

  return {
    needs: needs.map(n => { const v = n.amount === undefined ? null : convert(n.amount, n.currency!, currency, rates); return v === null ? n : { ...n, amount: roughly(v), currency }; }), stages, currency, handled, setup,
    note: [...all, ...live].some(r => r.currency !== currency) ? ratesNote(currency, rates) : null,
    figures: {
      waiting: { value: by("approval").value, count: by("approval").count, oldest: by("approval").oldest },
      ordered: monthToDate(placed, now),
      approval: approvalTime(decided.map(r => ({ sent: askedAt(r)!, decided: new Date(Math.max(...r.approvalSteps.map(s => s.decidedAt!.getTime()))) })), now),
      toPay: buyer && has("INVOICING") ? { value: payable.reduce((s, i) => s + i.amount, 0), count: payable.length, overdue: overdue.length } : null,
      arriving: { value: by("delivery").value, count: by("delivery").count, late: lateOrders.length },
    },
    months: monthly(mine(asked).map(r => ({ amount: r.amount, at: r.submittedAt ?? r.createdAt })), placed, period, now),
    orderedTotal: inPeriod.reduce((s, o) => s + o.amount, 0),
    categories: shares(inPeriod.map(o => ({ name: o.requisition?.category || o.supplier?.category || "No category", amount: o.amount }))),
    suppliers: shares(inPeriod.map(o => ({ name: o.supplier?.name ?? "No supplier yet", amount: o.amount, ...(o.supplier && buyer && { href: `/suppliers/${o.supplier.id}` }) }))),
    budgets: live.map(b => { const c = convert(b.committed, b.currency, currency, rates), a = convert(b.amount, b.currency, currency, rates), ok = c !== null && a !== null; return { id: b.id, name: b.name, pct: b.pct, committed: ok ? c : b.committed, amount: ok ? a : b.amount, currency: ok ? currency : b.currency, warnPct: b.warnPct }; }),
    facts: standsOut({ now, currency, links, waiting: deciding.map(r => ({ amount: inMain(r), at: r.at, status: r.status })), late: lateOrders, overdueInvoices: overdue, budgets: live, endingContracts: ending.map(c => ({ title: c.title, endDate: c.endDate! })) }),
  };
}

/** Contracts waiting for this person to approve. */
export const contractsFor = (user: { id: string; organizationId: string }) =>
  prisma.contract.findMany({ where: { organizationId: user.organizationId, status: "PENDING_APPROVAL", ownerId: { not: user.id }, OR: [{ approverId: user.id }, { approverId: null }] }, orderBy: { updatedAt: "asc" }, take: 50 });

type Bigger = { totalBefore: unknown; totalAfter: unknown; requestedBy: { name: string }; purchaseOrder: { poNumber: string; status: string; supplier: { name: string } | null } };
/** A change to an order already placed, or one not sent yet that costs more than was approved. */
export function changeWords(c: Bigger): { title: string; detail: string } {
  const order = `${c.purchaseOrder.poNumber}${c.purchaseOrder.supplier ? ` from ${c.purchaseOrder.supplier.name}` : ""}`;
  return c.purchaseOrder.status === "DRAFT" ? { title: `Above the approved amount: ${order}`, detail: `${c.requestedBy.name} is ready to order it` } : Number(c.totalAfter) > Number(c.totalBefore) ? { title: `Bigger order: ${order}`, detail: `${c.requestedBy.name} wants to raise the total` } : { title: `Change order: ${order}`, detail: `${c.requestedBy.name} wants to change it` };
}

/** Changes to orders that this person may agree to. */
export async function orderChangesFor(user: { id: string; organizationId: string }) {
  const pending = await prisma.orderChange.findMany({ where: { organizationId: user.organizationId, status: "PENDING" }, include: { purchaseOrder: { select: { poNumber: true, status: true, currency: true, supplier: { select: { name: true } } } }, requestedBy: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 50 });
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
      return { id: l.id, text, href: m.entityId ? `/${path}/${m.entityId}` : null, at: l.createdAt };
    }),
    ...actions.map(a => ({ id: a.id, text: `${getAgent(a.agentKey)?.title ?? "An agent"}: ${describeAction(a).title}`, href: describeAction(a).href ?? "/agents", at: a.createdAt })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 6);
  return { items, count: logCount + actionCount };
}
