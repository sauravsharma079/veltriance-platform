import { prisma } from "@/lib/prisma";
import { day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { LINE_ORDER } from "@/lib/lines";

// What someone should know before approving a request, looked up from past purchases. Facts only, each one checkable.

export type BriefFact = { warn: boolean; text: string };
const DAY = 86_400_000, PRICE_GAP = 0.1;
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Pure. Worth saying only when the price moved by a tenth or more. */
export function priceFact(l: { description: string; unitPrice: number }, last: { unitPrice: number; poNumber: string; at: Date } | null, currency: string): BriefFact | null {
  if (!last || last.unitPrice <= 0 || l.unitPrice <= 0) return null;
  const gap = (l.unitPrice - last.unitPrice) / last.unitPrice;
  if (Math.abs(gap) < PRICE_GAP - 1e-9) return null;
  return { warn: gap > 0, text: `${l.description} costs ${money(l.unitPrice, currency)} each here, ${Math.round(Math.abs(gap) * 100)}% ${gap > 0 ? "more" : "less"} than the ${money(last.unitPrice, currency)} paid on ${last.poNumber} (${day(last.at)}).` };
}

export async function requestBrief(requisitionId: string, organizationId: string, now = new Date()): Promise<BriefFact[]> {
  const req = await prisma.requisition.findFirst({ where: { id: requisitionId, organizationId }, include: { lineItems: { orderBy: LINE_ORDER, include: { supplier: { select: { id: true, name: true, preferred: true } } } }, organization: { select: { licensedModules: true, licenseExpiresAt: true } } } });
  if (!req) return [];
  const lines = req.lineItems.slice(0, 20), suppliers = [...new Map(lines.filter(l => l.supplier).map(l => [l.supplier!.id, l.supplier!])).values()];
  const [bought, recent, contracts, preferred] = await Promise.all([
    lines.length ? prisma.purchaseOrderLineItem.findMany({
      where: { OR: lines.map(l => ({ description: { equals: l.description.trim(), mode: "insensitive" as const } })), purchaseOrder: { organizationId, currency: req.currency, status: { notIn: ["DRAFT", "CANCELLED"] }, createdAt: { gte: new Date(now.getTime() - 365 * DAY) }, OR: [{ requisitionId: null }, { requisitionId: { not: req.id } }] } },
      select: { description: true, unitPrice: true, purchaseOrder: { select: { poNumber: true, createdAt: true } } }, orderBy: { purchaseOrder: { createdAt: "desc" } }, take: 100,
    }) : [],
    prisma.requisition.findMany({ where: { organizationId, id: { not: req.id }, status: { notIn: ["DRAFT", "CANCELLED", "REJECTED"] }, submittedAt: { gte: new Date(now.getTime() - 30 * DAY) } }, select: { requisitionNumber: true, title: true, submittedAt: true, requestor: { select: { name: true } }, lineItems: { select: { description: true } } }, orderBy: { submittedAt: "desc" }, take: 200 }),
    suppliers.length && hasModule(req.organization, "CONTRACTS") ? prisma.contract.findMany({ where: { organizationId, status: "ACTIVE", supplierId: { in: suppliers.map(s => s.id) } }, select: { title: true, contractNumber: true, endDate: true, supplier: { select: { name: true } } }, take: 3 }) : [],
    req.category && suppliers.length && !suppliers.some(s => s.preferred) ? prisma.supplier.findFirst({ where: { organizationId, status: "ACTIVE", preferred: true, category: { equals: req.category, mode: "insensitive" } }, select: { name: true } }) : null,
  ]);
  const seen = new Set<string>(), facts: BriefFact[] = [];
  for (const l of lines) {
    if (seen.has(l.description.toLowerCase())) continue;
    seen.add(l.description.toLowerCase());
    const last = bought.find(b => same(b.description, l.description));
    const f = priceFact({ description: l.description, unitPrice: Number(l.unitPrice) }, last ? { unitPrice: Number(last.unitPrice), poNumber: last.purchaseOrder.poNumber, at: last.purchaseOrder.createdAt } : null, req.currency);
    if (f) facts.push(f);
  }
  const twin = recent.find(r => same(r.title, req.title) || (r.lineItems.length > 0 && r.lineItems.length === req.lineItems.length && r.lineItems.every(x => req.lineItems.some(l => same(l.description, x.description)))));
  if (twin) facts.push({ warn: true, text: `Looks like ${twin.requisitionNumber}, which ${twin.requestor.name} asked for on ${day(twin.submittedAt!)}. Check it isn't the same purchase twice.` });
  for (const c of contracts) facts.push({ warn: false, text: `${c.supplier?.name ?? "This supplier"} has a contract with you: ${c.title} (${c.contractNumber}${c.endDate ? `, until ${day(c.endDate)}` : ""}).` });
  if (preferred) facts.push({ warn: true, text: `${preferred.name} is your preferred supplier for ${req.category}, but this request uses someone else.` });
  return facts.slice(0, 8);
}
