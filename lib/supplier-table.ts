import type { LicenseModule, Prisma } from "@prisma/client";
import { hasModule } from "@/lib/licensing";
import { DOC_TYPE_LABELS } from "@/lib/onboarding-requirements";
import { prisma } from "@/lib/prisma";
import { showIn, together } from "@/lib/rates";
import { coverage, type RiskBreakdown } from "@/lib/supplier-risk";
import { nextFor, SOON, type Next } from "@/lib/supplier-next";
import { LIVE_ORDER } from "@/lib/order-status";

/** What someone sees about suppliers in a list. Someone who only asks for purchases sees their own orders, so a total would mislead. */
export function supplierSight(org: { licensedModules: LicenseModule[]; licenseExpiresAt: Date | null }, role: string) {
  const inside = role !== "REQUESTOR";
  const buyer = role === "PROCUREMENT" || role === "ADMIN";
  return { spend: inside && hasModule(org, "INTAKE_TO_PO"), risks: inside && hasModule(org, "SUPPLIER_RISK"), contracts: buyer && hasModule(org, "CONTRACTS"), onboarding: hasModule(org, "SUPPLIER_RISK"), next: inside };
}
export type Sight = ReturnType<typeof supplierSight>;
export type Sum = { currency: string; amount: number };

/** Orders that reached the supplier. One still being prepared, or called off, was never spent. */
const SPENT = { status: { notIn: ["DRAFT", "CANCELLED"] } } satisfies Prisma.PurchaseOrderWhereInput;
/** Ordered from each supplier, as one amount in the currency the workspace shows totals in. For overviews, never for a decision. */
export async function spendBySupplier(organizationId: string, ids?: string[]): Promise<Map<string, Sum[]>> {
  const [rows, show] = await Promise.all([prisma.purchaseOrder.groupBy({ by: ["supplierId", "currency"], where: { organizationId, ...SPENT, supplierId: ids ? { in: ids } : { not: null } }, _sum: { totalAmount: true } }), showIn(organizationId)]);
  const out = new Map<string, Sum[]>();
  for (const r of rows) { const amount = Number(r._sum.totalAmount ?? 0); if (amount > 0) out.set(r.supplierId!, [...(out.get(r.supplierId!) ?? []), { currency: r.currency, amount }]); }
  return new Map([...out].map(([id, sums]) => [id, together(sums, show.currency, show.rates)]));
}
/** The same for one supplier, by the site it was ordered from. What was ordered before they had sites is under null. */
export async function spendBySite(organizationId: string, supplierId: string): Promise<Map<string | null, Sum[]>> {
  const [rows, show] = await Promise.all([prisma.purchaseOrder.groupBy({ by: ["siteId", "currency"], where: { organizationId, ...SPENT, supplierId }, _sum: { totalAmount: true } }), showIn(organizationId)]), out = new Map<string | null, Sum[]>();
  for (const r of rows) { const amount = Number(r._sum.totalAmount ?? 0); if (amount > 0) out.set(r.siteId, [...(out.get(r.siteId) ?? []), { currency: r.currency, amount }]); }
  return new Map([...out].map(([id, sums]) => [id, together(sums, show.currency, show.rates)]));
}
export const addSums = (all: Sum[]): Sum[] => [...all.reduce((m, s) => m.set(s.currency, (m.get(s.currency) ?? 0) + s.amount), new Map<string, number>())].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount);

export async function openRisks(organizationId: string, ids?: string[]): Promise<Map<string, number>> {
  const rows = await prisma.riskFinding.groupBy({ by: ["supplierId"], where: { organizationId, status: { not: "CLOSED" }, ...(ids && { supplierId: { in: ids } }) }, _count: true });
  return new Map(rows.map(r => [r.supplierId, r._count]));
}

const ROW = { id: true, name: true, code: true, category: true, city: true, country: true, costCenter: true, tags: true, status: true, preferred: true, riskLevel: true, riskBreakdown: true, portalSubmittedAt: true, portalInvitedAt: true, nextReassessmentDue: true, assignedUser: { select: { name: true } } } satisfies Prisma.SupplierSelect;
export type SupplierRow = Prisma.SupplierGetPayload<{ select: Omit<typeof ROW, "riskBreakdown"> }> & { /** What the rating rests on. */ checked: string | null; spend: Sum[]; /** Orders placed and not finished. */ open: number; next: Next[] };

export async function supplierRows(organizationId: string, sight: Sight, find: { where: Prisma.SupplierWhereInput; orderBy?: Prisma.SupplierOrderByWithRelationInput[]; take?: number }): Promise<SupplierRow[]> {
  const rows = await prisma.supplier.findMany({ ...find, where: { AND: [find.where], organizationId }, select: ROW }), ids = rows.map(r => r.id), mine = { supplierId: { in: ids } }, now = new Date();
  if (ids.length === 0) return [];
  const [spend, findings, documents, contracts, live] = await Promise.all([
    sight.spend ? spendBySupplier(organizationId, ids) : null,
    sight.risks ? prisma.riskFinding.findMany({ where: { ...mine, status: { not: "CLOSED" } }, select: { supplierId: true, dueDate: true } }) : [],
    sight.risks ? prisma.supplierDocument.findMany({ where: { ...mine, status: { not: "REJECTED" } }, orderBy: { createdAt: "desc" }, select: { supplierId: true, type: true, expiryDate: true } }) : [],
    sight.contracts ? prisma.contract.findMany({ where: { ...mine, organizationId, status: "ACTIVE", endDate: { gte: now, lte: new Date(now.getTime() + SOON.contract * 864e5) } }, select: { supplierId: true, endDate: true, autoRenew: true } }) : [],
    sight.spend ? prisma.purchaseOrder.groupBy({ by: ["supplierId"], where: { organizationId, ...mine, status: { in: LIVE_ORDER as never } }, _count: true }) : [],
  ]);
  return rows.map(({ riskBreakdown, ...r }) => {
    const b = riskBreakdown as unknown as RiskBreakdown | null;
    const newest = new Map<string, Date | null>();
    for (const d of documents) if (d.supplierId === r.id && !newest.has(d.type)) newest.set(d.type, d.expiryDate);
    return { ...r, riskLevel: sight.risks ? r.riskLevel : null, checked: sight.risks && r.riskLevel && b?.domains ? coverage(b) : null, spend: spend?.get(r.id) ?? [], open: live.find(x => x.supplierId === r.id)?._count ?? 0, next: sight.next ? nextFor({
      ...r, nextReassessmentDue: sight.risks ? r.nextReassessmentDue : null, findings: findings.filter(f => f.supplierId === r.id), contracts: contracts.flatMap(c => (c.supplierId === r.id && c.endDate ? [{ endDate: c.endDate, autoRenew: c.autoRenew }] : [])),
      documents: [...newest].flatMap(([type, expires]) => (expires ? [{ label: DOC_TYPE_LABELS[type] ?? "A document", expires }] : [])),
    }, sight.onboarding, now) : [] };
  });
}

/** Suppliers someone here has to do something about, most pressing first. */
export async function needingAttention(organizationId: string, sight: Sight, where: Prisma.SupplierWhereInput): Promise<SupplierRow[]> {
  if (!sight.next) return [];
  const now = new Date(), within = (days: number) => new Date(now.getTime() + days * 864e5);
  // Wider than the answer, so nothing is missed: nextFor decides, as it does for every row.
  const maybe: Prisma.SupplierWhereInput = { status: { in: ["ACTIVE", "PENDING_APPROVAL"] }, OR: [
    { status: "PENDING_APPROVAL" }, { nextReassessmentDue: { lt: now } }, { riskFindings: { some: { status: { not: "CLOSED" } } } }, { documents: { some: { expiryDate: { lt: within(SOON.document) } } } }, { contracts: { some: { status: "ACTIVE", endDate: { gte: now, lte: within(SOON.contract) } } } },
  ] };
  const rows = await supplierRows(organizationId, sight, { where: { AND: [where, maybe] }, orderBy: [{ name: "asc" }], take: 2000 }), worst = (r: SupplierRow) => (r.next[0].tone === "bad" ? 0 : 1);
  return rows.filter(r => r.next.some(n => n.act)).sort((a, b) => worst(a) - worst(b));
}

export type Share = { currency: string; total: number; most: number; suppliers: number; parts: { id: string | null; name: string; amount: number }[]; others: boolean };
/** Pure: where the money goes in one currency. Anyone under 8%, or past the first five, is counted together. */
export function shareOf(spend: Map<string, Sum[]>, names: Map<string, string>, currency: string): Share | null {
  const all = [...spend].map(([id, sums]) => ({ id, name: names.get(id) ?? "", amount: sums.find(s => s.currency === currency)?.amount ?? 0 })).filter(s => s.amount > 0 && s.name).sort((a, b) => b.amount - a.amount);
  const total = all.reduce((n, s) => n + s.amount, 0);
  if (total === 0) return null;
  const big = all.filter((s, i) => i < 5 && s.amount / total >= 0.08), rest = all.slice(big.length);
  return { currency, total, most: all[0].amount, suppliers: all.length, parts: [...big, ...(rest.length ? [{ id: null, name: `${rest.length} other${rest.length === 1 ? "" : "s"}`, amount: rest.reduce((n, s) => n + s.amount, 0) }] : [])], others: [...spend.values()].some(s => s.some(x => x.currency !== currency)) };
}

/** What suppliers are already sorted by, offered when editing one so the same thing isn't spelled two ways. */
export async function sortingInUse(organizationId: string) {
  const [all, centres] = await Promise.all([
    prisma.supplier.findMany({ where: { organizationId, OR: [{ tier: { not: null } }, { groupName: { not: null } }, { costCenter: { not: null } }, { tags: { isEmpty: false } }] }, select: { tier: true, groupName: true, costCenter: true, tags: true }, take: 5000 }),
    prisma.lookup.findMany({ where: { organizationId, type: "COST_CENTER", active: true }, orderBy: { label: "asc" }, select: { label: true } }),
  ]);
  const each = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return { tier: each(["Tier 1", "Tier 2", "Tier 3", ...all.map(s => s.tier)]), groupName: each(all.map(s => s.groupName)), costCenter: each([...centres.map(c => c.label), ...all.map(s => s.costCenter)]), tags: each(all.flatMap(s => s.tags)) };
}
