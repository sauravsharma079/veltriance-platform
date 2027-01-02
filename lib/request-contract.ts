import { logAudit } from "@/lib/audit";
import { wake } from "@/lib/agents/events";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { withNumber } from "@/lib/numbering";
import { prisma } from "@/lib/prisma";
import { contractOnlyForServices, WAIVED } from "@/lib/part-quotes";
import type { ContractNews } from "@/lib/requisition-journey";
import { NOT_DEACTIVATED } from "@/lib/user-status";

// Some requests need a signed contract before anything is ordered. The draft starts by itself once the request is
// approved, the order waits as a draft, and signing the contract sends it.

/** Which of these suppliers have a signed contract that's still in force. */
export async function covered(organizationId: string, supplierIds: string[]): Promise<Set<string>> {
  if (supplierIds.length === 0) return new Set();
  const on = await prisma.contract.findMany({ where: { organizationId, status: "ACTIVE", type: { not: "NDA" }, supplierId: { in: supplierIds }, OR: [{ endDate: null }, { endDate: { gt: new Date() } }] }, select: { supplierId: true } });
  return new Set(on.map(c => c.supplierId!));
}

/** Goods don't wait when the contract is only asked for because the services are large. */
const waits = (answers: unknown, lines: { itemType: string }[] | undefined) => !contractOnlyForServices(answers) || !lines || lines.some(l => l.itemType === "SERVICES");

const ENDED = ["CANCELLED", "TERMINATED", "EXPIRED"] as const;
/** What stops an order going out, or null. */
export async function contractBlocker(po: { organizationId: string; supplierId: string | null; supplier: { name: string } | null; requisition: { requireContract?: boolean; customFieldAnswers?: unknown } | null; lineItems?: { itemType: string }[] }): Promise<string | null> {
  if (!po.requisition?.requireContract || !po.supplierId || !waits(po.requisition.customFieldAnswers, po.lineItems)) return null;
  return (await covered(po.organizationId, [po.supplierId])).has(po.supplierId) ? null : `This order waits for a signed contract with ${po.supplier?.name ?? "the supplier"}. It goes out by itself once everyone has signed`;
}

type Line = { description: string; quantity: unknown; unit: string | null; unitPrice: unknown; lineTotal: unknown; scope: string | null };
const schedule = (lines: Line[], currency: string) => lines.map((l, i) => `${i + 1}. ${l.description}: ${Number(l.quantity)}${l.unit ? ` ${l.unit}` : ""} × ${money(Number(l.unitPrice), currency)} = ${money(Number(l.lineTotal), currency)}${l.scope ? `\n   Includes: ${l.scope}` : ""}`).join("\n");

/** Starts a draft with every supplier on this request's orders who isn't covered yet. Safe to call again: it never makes a second one. */
export async function startContracts(o: { requisitionId: string; organizationId: string }): Promise<number> {
  const req = await prisma.requisition.findFirst({
    where: { id: o.requisitionId, organizationId: o.organizationId, requireContract: true },
    select: { id: true, requisitionNumber: true, title: true, customFieldAnswers: true, organization: { select: { name: true } }, purchaseOrders: { where: { status: { not: "CANCELLED" }, supplierId: { not: null } }, select: { supplierId: true, currency: true, totalAmount: true, supplier: { select: { name: true } }, lineItems: { select: { itemType: true, description: true, quantity: true, unit: true, unitPrice: true, lineTotal: true, scope: true } } } } },
  });
  if (!req) return 0;
  const needed = req.purchaseOrders.filter(p => waits(req.customFieldAnswers, p.lineItems));
  if (needed.length === 0) return 0;
  const has = await covered(o.organizationId, needed.map(p => p.supplierId!)), ids = [...new Set(needed.map(p => p.supplierId!))].filter(id => !has.has(id));
  if (ids.length === 0) return 0;
  const staff = await prisma.user.findMany({ where: { organizationId: o.organizationId, role: { in: ["PROCUREMENT", "ADMIN"] }, ...NOT_DEACTIVATED, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { id: true, name: true, email: true, role: true }, orderBy: { createdAt: "asc" } });
  const owner = staff.find(u => u.role === "PROCUREMENT") ?? staff[0];
  if (!owner) return 0;
  let made = 0;
  for (const supplierId of ids) {
    const orders = needed.filter(p => p.supplierId === supplierId), name = orders[0].supplier!.name, currency = orders[0].currency, value = orders.reduce((n, p) => n + Number(p.totalAmount), 0);
    const contract = await withNumber("CONTRACT", o.organizationId, contractNumber => prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Requisition" WHERE id = ${req.id} FOR UPDATE`;
      if (await tx.contract.count({ where: { requisitionId: req.id, supplierId, status: { notIn: [...ENDED] } } })) return null;
      return tx.contract.create({
        data: {
          organizationId: o.organizationId, contractNumber, requisitionId: req.id, supplierId, ownerId: owner.id, type: "PURCHASE_AGREEMENT", title: `${req.title}, ${name}`.slice(0, 200), currency, value,
          description: `Needed before ${req.requisitionNumber} can be ordered.`,
          versions: { create: { versionNumber: 1, source: "HUMAN", createdById: owner.id, createdByName: "Ocriwa", changeNote: `Started for ${req.requisitionNumber}`, body: `WHAT IS BEING BOUGHT (from ${req.requisitionNumber}: ${req.title})\nSupplier: ${name}\n\n${orders.map(p => schedule(p.lineItems, p.currency)).join("\n")}\n\nTotal: ${money(value, currency)}\n\n[Use "Draft with AI" to build the full agreement around this.]` } },
        },
      });
    }));
    if (!contract) continue;
    made++;
    await logAudit({ organizationId: o.organizationId, userName: "Ocriwa", action: "CREATED", entity: "CONTRACT", entityId: contract.id, entityLabel: `${contract.contractNumber} ${contract.title}`, details: { fromRequisition: req.requisitionNumber } });
    wake(o.organizationId, "contract-negotiator", { contractId: contract.id });
    await sendEmail({ to: owner.email, subject: `Contract needed: ${req.title}`, text: `Hello ${owner.name},\n\n${req.requisitionNumber} (${req.title}) is approved, and it needs a signed contract with ${name} before it's ordered. I've started ${contract.contractNumber} with what's being bought. The order goes out by itself once everyone has signed.\n\n${publicBaseUrl()}/contracts/${contract.id}\n\n${req.organization.name}` }).catch(() => {});
  }
  return made;
}

/** How the contract is going, for the request's progress. Null when it neither needs one nor has one. */
export async function contractNews(organizationId: string, r: { id: string; status?: string; requireContract: boolean; customFieldAnswers?: unknown; purchaseOrders: { status: string; supplierId: string | null; lineItems?: { itemType: string }[] }[] }): Promise<ContractNews | null> {
  if (!r.requireContract && (r.customFieldAnswers as Record<string, unknown> | null | undefined)?.[WAIVED]) return null;
  const linked = await prisma.contract.findMany({ where: { organizationId, requisitionId: r.id, status: { notIn: [...ENDED] } }, orderBy: { createdAt: "asc" }, select: { id: true, contractNumber: true, status: true, supplierId: true, supplier: { select: { name: true } } } });
  if (!r.requireContract && linked.length === 0) return null;
  const ids = [...new Set(r.purchaseOrders.filter(p => p.status !== "CANCELLED" && waits(r.customFieldAnswers, p.lineItems)).flatMap(p => (p.supplierId ? [p.supplierId] : [])))], has = r.requireContract ? await covered(organizationId, ids) : null;
  return { required: r.requireContract, done: has ? ids.length > 0 && ids.every(id => has.has(id)) : linked.every(c => c.status === "ACTIVE"), contracts: linked.map(c => ({ id: c.id, number: c.contractNumber, status: c.status, supplier: c.supplier?.name ?? null })) };
}
