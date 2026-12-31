import { logAudit } from "@/lib/audit";
import { askAboutHigherOrder } from "@/lib/award-approval";
import { fromRequest, LINE_ORDER } from "@/lib/lines";
import { canPrice, WITH_APPROVAL } from "@/lib/order-approval";
import { prisma } from "@/lib/prisma";

type Priced = { id: string; quantity: unknown; lineTotal: unknown; taxRate: number };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pure. What the order comes to once its missing prices are in. Only items without a price can be given one. */
export function planPrices(lines: Priced[], tax: number, prices: { id: string; unitPrice: number }[]): { error: string } | { set: { id: string; unitPrice: number; lineTotal: number }[]; subtotal: number; taxAmount: number; totalAmount: number } {
  if (new Set(prices.map(p => p.id)).size !== prices.length || prices.some(p => !lines.some(l => l.id === p.id))) return { error: "One of the items isn't on this order" };
  if (prices.some(p => Number(lines.find(l => l.id === p.id)!.lineTotal) > 0)) return { error: "One of the items already has a price. Reload the page" };
  const set = prices.map(p => ({ ...p, lineTotal: r2(Number(lines.find(l => l.id === p.id)!.quantity) * p.unitPrice) }));
  if (set.length === 0 || set.some(s => s.lineTotal <= 0)) return { error: "Enter a price above zero" };
  const subtotal = r2(lines.reduce((n, l) => n + (set.find(s => s.id === l.id)?.lineTotal ?? Number(l.lineTotal)), 0));
  const taxAmount = r2(tax + set.reduce((n, s) => n + s.lineTotal * lines.find(l => l.id === s.id)!.taxRate, 0));
  return { set, subtotal, taxAmount, totalAmount: r2(subtotal + taxAmount) };
}

/**
 * Fills in what a request left open. Its approvers agreed to the purchase without knowing the price, so someone other than
 * the buyer is asked about the real total straight away, and the order goes out once they agree.
 */
export async function priceOrder(o: { organizationId: string; actor: { id: string; name: string }; poId: string; prices: { id: string; unitPrice: number }[]; origin?: string }): Promise<{ status: number; json: { error?: string; asked?: boolean; note?: string } }> {
  const po = await prisma.purchaseOrder.findFirst({ where: { id: o.poId, organizationId: o.organizationId }, select: { id: true, poNumber: true, status: true, taxAmount: true, lineItems: { orderBy: LINE_ORDER }, ...WITH_APPROVAL } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (po.status !== "DRAFT") return { status: 409, json: { error: "This order isn't waiting to be sent any more" } };
  if (!canPrice(po)) return { status: 409, json: { error: "Prices can't be added to this order now. Reload the page" } };

  const asked = po.requisition ? await prisma.requisitionLineItem.findMany({ where: { requisitionId: po.requisition.id }, orderBy: LINE_ORDER, select: { description: true, taxRate: true } }) : [];
  const plan = planPrices(po.lineItems.map(l => ({ ...l, taxRate: Number(fromRequest(asked, l.description)?.taxRate ?? 0) })), Number(po.taxAmount), o.prices);
  if ("error" in plan) return { status: 422, json: { error: plan.error } };

  const saved = await prisma.$transaction(async tx => {
    // Claimed by its old total, so two people pricing it at once can't both succeed.
    const claimed = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: "DRAFT", totalAmount: po.totalAmount, changes: { none: { status: "PENDING" } } }, data: { subtotal: plan.subtotal, taxAmount: plan.taxAmount, totalAmount: plan.totalAmount } });
    if (claimed.count === 0) return false;
    for (const s of plan.set) await tx.purchaseOrderLineItem.update({ where: { id: s.id }, data: { unitPrice: s.unitPrice, lineTotal: s.lineTotal } });
    return true;
  });
  if (!saved) return { status: 409, json: { error: "This order was just changed by someone else. Reload the page" } };
  await logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "UPDATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { priced: plan.set.length, totalBefore: Number(po.totalAmount), totalAfter: plan.totalAmount } });
  if (!po.requisition) return { status: 200, json: { asked: false } };
  const r = await askAboutHigherOrder({ organizationId: o.organizationId, actor: o.actor, poId: po.id, origin: o.origin });
  // The prices are in either way. When nobody can be asked yet, the order's page says so and offers it again.
  return { status: 200, json: { asked: r.status === 202, ...(r.status === 422 && { note: r.json.error }) } };
}
