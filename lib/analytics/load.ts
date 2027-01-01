import type { LicenseModule } from "@prisma/client";
import { codesOf, readCode, type Coded } from "@/lib/account-codes";
import { chartsFor } from "@/lib/account-codes-server";
import { buildReport, NO_CATEGORY, NO_DEPARTMENT, type Facts } from "@/lib/analytics/build";
import type { Choice, Report } from "@/lib/analytics/types";
import { periodStart } from "@/lib/dashboard-numbers";
import { prisma } from "@/lib/prisma";
import { priceNow, WITH_PRICE } from "@/lib/request-amount";
import { STAGE } from "@/lib/requisition-journey";
import { openedAt } from "@/lib/step-times";
import { mainCurrency } from "@/lib/today";

const DAY = 86_400_000;
export const PERIODS = [3, 6, 12] as const;
export type Options = { categories: string[]; departments: string[]; currencies: string[] };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
/** What someone asked to see, from the address. Anything that isn't a real choice is ignored. */
export const readChoice = (q: Record<string, unknown>): Choice => ({ months: PERIODS.find(p => String(p) === q.months) ?? 6, category: text(q.category), department: text(q.department), currency: /^[A-Z]{3}$/.test(String(q.currency)) ? String(q.currency) : null });

/** Everything the report is made of, for one workspace. Only the buying team may see it, so nothing here is narrowed to a person. */
export async function getReport(org: { id: string; name: string }, modules: LicenseModule[], choice: Choice, now = new Date()): Promise<{ report: Report; options: Options }> {
  const has = { invoices: modules.includes("INVOICING"), contracts: modules.includes("CONTRACTS"), sourcing: modules.includes("SOURCING"), risk: modules.includes("SUPPLIER_RISK") };
  const since = periodStart(choice.months * 2, now), organizationId = org.id;
  const [orders, requests, invoices, contracts, events, first, charts] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { organizationId, status: { notIn: ["DRAFT", "CANCELLED"] }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, select: {
      id: true, poNumber: true, createdAt: true, totalAmount: true, currency: true, status: true, expectedDelivery: true, chartOfAccountId: true, glCoding: true, supplierId: true, supplier: { select: { name: true, country: true, riskLevel: true, category: true } }, createdBy: { select: { name: true } },
      requisition: { select: { category: true, department: true, costCenter: true, submittedAt: true, chartOfAccountId: true, glCoding: true, requestor: { select: { name: true, department: true } } } }, receipts: { select: { receivedAt: true }, orderBy: { receivedAt: "desc" }, take: 1 }, lineItems: { select: { itemType: true, pricingType: true, lineTotal: true, glCoaId: true, glCoding: true, glAccount: true } } } }),
    prisma.requisition.findMany({ where: { organizationId, status: { notIn: ["DRAFT", "CANCELLED"] }, OR: [{ submittedAt: { gte: since } }, { submittedAt: null, createdAt: { gte: since } }] }, orderBy: { createdAt: "desc" }, select: {
      id: true, requisitionNumber: true, title: true, status: true, category: true, department: true, intakeSource: true, submittedAt: true, createdAt: true, requestor: { select: { name: true, department: true } }, ...WITH_PRICE, approvalSteps: { select: { sequence: true, stepType: true, stepLabel: true, status: true, decidedAt: true } } } }),
    has.invoices ? prisma.invoice.findMany({ where: { organizationId, OR: [{ invoiceDate: { gte: since } }, { paidAt: { gte: since } }, { status: { notIn: ["PAID", "REJECTED"] } }] }, orderBy: { invoiceDate: "desc" }, select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, paidAt: true, totalAmount: true, currency: true, status: true, overridden: true, supplier: { select: { name: true, category: true } }, purchaseOrder: { select: { requisition: { select: { category: true, department: true, requestor: { select: { department: true } } } } } } } }) : [],
    has.contracts ? prisma.contract.findMany({ where: { organizationId, status: { in: ["ACTIVE", "EXPIRED", "PENDING_SIGNATURE", "PENDING_APPROVAL", "NEGOTIATION"] } }, orderBy: { endDate: "asc" }, select: { id: true, contractNumber: true, title: true, status: true, startDate: true, endDate: true, publishedAt: true, value: true, currency: true, supplierId: true, supplier: { select: { name: true } } } }) : [],
    has.sourcing ? prisma.sourcingEvent.findMany({ where: { organizationId, status: "AWARDED", awardedInviteId: { not: null }, awardedAt: { gte: since } }, select: { id: true, eventNumber: true, title: true, currency: true, category: true, awardedAt: true, awardedInviteId: true, invites: { where: { status: "SUBMITTED" }, select: { id: true, bid: { select: { totalAmount: true, currency: true } } } } } }) : [],
    prisma.purchaseOrder.groupBy({ by: ["supplierId"], where: { organizationId, supplierId: { not: null }, status: { notIn: ["DRAFT", "CANCELLED"] } }, _min: { createdAt: true } }),
    chartsFor(organizationId, true),
  ]);
  const currency = choice.currency ?? mainCurrency([...orders, ...requests].map(r => r.currency));
  const coded = (...from: (Coded & { chartOfAccountId?: string | null } | null | undefined)[]) => { for (const x of from) if (x && (codesOf(x) || x.glAccount)) { const t = readCode(charts, { ...x, glCoaId: x.glCoaId ?? x.chartOfAccountId }); if (t) return t.words; } return null; };
  const name = (v: string | null | undefined, none: string) => v?.trim() || none;
  const facts: Facts = {
    company: org.name, currency, now, choice, has, firstOrder: new Map(first.map(x => [x.supplierId!, x._min.createdAt!])),
    orders: orders.map(o => ({
      id: o.id, number: o.poNumber, at: o.createdAt, amount: Number(o.totalAmount), currency: o.currency, status: o.status, supplierId: o.supplierId, supplier: o.supplier?.name ?? null, country: o.supplier?.country?.trim() || null, risk: o.supplier?.riskLevel ?? null,
      category: name(o.requisition?.category || o.supplier?.category, NO_CATEGORY), department: name(o.requisition?.department || o.requisition?.requestor.department, NO_DEPARTMENT), costCentre: o.requisition?.costCenter?.trim() || null, account: coded(o, ...o.lineItems, o.requisition), requester: o.requisition?.requestor.name ?? o.createdBy.name,
      due: o.expectedDelivery, arrived: o.status === "RECEIVED" || o.status === "CLOSED" ? o.receipts[0]?.receivedAt ?? null : null, services: o.lineItems.filter(l => l.itemType === "SERVICES" || l.pricingType === "AMOUNT").reduce((n, l) => n + Number(l.lineTotal), 0), requestSubmitted: o.requisition?.submittedAt ?? null,
    })),
    requests: requests.map(r => {
      const done = r.approvalSteps.filter(x => x.decidedAt && (x.status === "APPROVED" || x.status === "REJECTED")), over = ["APPROVED", "PO_CREATED", "REJECTED"].includes(r.status), price = priceNow(r), live = r.purchaseOrders.filter(p => p.status !== "CANCELLED");
      return {
        id: r.id, number: r.requisitionNumber, title: r.title, at: r.submittedAt ?? r.createdAt, amount: Number(r.totalAmount) > 0 ? Number(r.totalAmount) : price.amount, currency: Number(r.totalAmount) > 0 ? r.currency : price.currency, status: r.status, category: name(r.category, NO_CATEGORY), department: name(r.department || r.requestor.department, NO_DEPARTMENT), requester: r.requestor.name, source: r.intakeSource,
        automatic: r.approvalSteps.length === 0 && over, decided: over && done.length ? new Date(Math.max(...done.map(x => x.decidedAt!.getTime()))) : null, ordered: live.some(p => p.status !== "DRAFT"), delivered: live.length > 0 && live.every(p => p.status === "RECEIVED" || p.status === "CLOSED"),
        steps: done.flatMap(x => { const at = openedAt(r, x.sequence); return at && x.decidedAt! >= at ? [{ label: x.stepLabel?.trim() || STAGE[x.stepType] || "Approval", days: (x.decidedAt!.getTime() - at.getTime()) / DAY }] : []; }),
      };
    }),
    invoices: invoices.map(i => ({ id: i.id, number: i.invoiceNumber, supplier: i.supplier.name, at: i.invoiceDate, due: i.dueDate, paid: i.paidAt, amount: Number(i.totalAmount), currency: i.currency, status: i.status, overridden: i.overridden, category: name(i.purchaseOrder?.requisition?.category || i.supplier.category, NO_CATEGORY), department: name(i.purchaseOrder?.requisition?.department || i.purchaseOrder?.requisition?.requestor.department, NO_DEPARTMENT) })),
    contracts: contracts.map(c => ({ id: c.id, number: c.contractNumber, title: c.title, supplierId: c.supplierId, supplier: c.supplier?.name ?? null, status: c.status, start: c.startDate ?? c.publishedAt, end: c.endDate, value: c.value === null ? null : Number(c.value), currency: c.currency })),
    quotes: events.flatMap(e => { const bids = e.invites.filter(i => i.bid && i.bid.currency === e.currency), won = bids.find(i => i.id === e.awardedInviteId); return won ? [{ id: e.id, number: e.eventNumber, title: e.title, at: e.awardedAt!, currency: e.currency, category: name(e.category, NO_CATEGORY), won: Number(won.bid!.totalAmount), all: bids.map(i => Number(i.bid!.totalAmount)) }] : []; }),
  };
  const sorted = (list: string[], none: string) => [...new Set(list)].filter(x => x !== none).sort((a, b) => a.localeCompare(b));
  return { report: buildReport(facts), options: {
    categories: sorted([...facts.orders, ...facts.requests].map(x => x.category), NO_CATEGORY), departments: sorted([...facts.orders, ...facts.requests].map(x => x.department), NO_DEPARTMENT),
    currencies: [...new Set([currency, ...[...orders, ...requests, ...invoices].map(x => x.currency)])],
  } };
}
