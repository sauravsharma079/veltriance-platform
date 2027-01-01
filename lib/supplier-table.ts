import type { LicenseModule, Prisma } from "@prisma/client";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";

/** What someone sees about suppliers in a list. Someone who only asks for purchases sees their own orders, so a total would mislead. */
export function supplierSight(org: { licensedModules: LicenseModule[]; licenseExpiresAt: Date | null }, role: string) {
  const inside = role !== "REQUESTOR";
  return { spend: inside && hasModule(org, "INTAKE_TO_PO"), risks: inside && hasModule(org, "SUPPLIER_RISK") };
}
export type Sight = ReturnType<typeof supplierSight>;
export type Sum = { currency: string; amount: number };

/** Orders that reached the supplier. One still being prepared, or called off, was never spent. */
const SPENT = { status: { notIn: ["DRAFT", "CANCELLED"] } } satisfies Prisma.PurchaseOrderWhereInput;
/** Ordered from each supplier, largest first. Currencies are never added together. */
export async function spendBySupplier(organizationId: string, ids?: string[]): Promise<Map<string, Sum[]>> {
  const rows = await prisma.purchaseOrder.groupBy({ by: ["supplierId", "currency"], where: { organizationId, ...SPENT, supplierId: ids ? { in: ids } : { not: null } }, _sum: { totalAmount: true } });
  const out = new Map<string, Sum[]>();
  for (const r of rows) { const amount = Number(r._sum.totalAmount ?? 0); if (amount > 0) out.set(r.supplierId!, [...(out.get(r.supplierId!) ?? []), { currency: r.currency, amount }]); }
  for (const s of out.values()) s.sort((a, b) => b.amount - a.amount);
  return out;
}
export const addSums = (all: Sum[]): Sum[] => [...all.reduce((m, s) => m.set(s.currency, (m.get(s.currency) ?? 0) + s.amount), new Map<string, number>())].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount);

export async function openRisks(organizationId: string, ids?: string[]): Promise<Map<string, number>> {
  const rows = await prisma.riskFinding.groupBy({ by: ["supplierId"], where: { organizationId, status: { not: "CLOSED" }, ...(ids && { supplierId: { in: ids } }) }, _count: true });
  return new Map(rows.map(r => [r.supplierId, r._count]));
}

const ROW = { id: true, name: true, code: true, category: true, costCenter: true, tags: true, status: true, preferred: true, riskLevel: true, portalSubmittedAt: true, portalInvitedAt: true, assignedUser: { select: { name: true } } } satisfies Prisma.SupplierSelect;
export type SupplierRow = Prisma.SupplierGetPayload<{ select: typeof ROW }> & { spend: Sum[]; open: number };

export async function supplierRows(organizationId: string, sight: Sight, find: { where: Prisma.SupplierWhereInput; orderBy?: Prisma.SupplierOrderByWithRelationInput[]; take?: number }): Promise<SupplierRow[]> {
  const rows = await prisma.supplier.findMany({ ...find, where: { AND: [find.where], organizationId }, select: ROW }), ids = rows.map(r => r.id);
  if (ids.length === 0) return [];
  const [spend, open] = await Promise.all([sight.spend ? spendBySupplier(organizationId, ids) : null, sight.risks ? openRisks(organizationId, ids) : null]);
  return rows.map(r => ({ ...r, spend: spend?.get(r.id) ?? [], open: open?.get(r.id) ?? 0 }));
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
