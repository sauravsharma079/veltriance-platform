import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { rematchInvoicesForPo } from "@/lib/invoicing";
import { LIVE_ORDER } from "@/lib/order-status";
import { sendPurchaseOrder } from "@/lib/po-send";
import { errorDetail, errorMessage } from "@/lib/errors";
import { LINE_ORDER } from "@/lib/lines";
import { markReceipts } from "@/lib/receiving";

export type Revision = { paymentTerms?: string; deliveryAddress?: string; notes?: string; expectedDelivery?: Date | null; lineItems: { id: string; quantity: number; unitPrice: number }[] };
type Line = { id: string; description: string; pricingType: string; quantity: number; unitPrice: number; receivedQty: number };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pure: checks a revision against the order and works out the new totals. Tax moves in proportion to the goods. */
export function planRevision(lines: Line[], tax: number, changes: Revision["lineItems"]): { error: string } | { changed: { id: string; quantity: number; unitPrice: number; lineTotal: number }[]; subtotal: number; taxAmount: number; totalAmount: number } {
  const byId = new Map(changes.map(c => [c.id, c]));
  if (byId.size !== changes.length || changes.some(c => !lines.some(l => l.id === c.id))) return { error: "One of the lines isn't on this order" };
  const next = lines.map(l => ({ ...l, ...(byId.get(l.id) ?? {}) }));
  for (const l of next) {
    const was = lines.find(x => x.id === l.id)!;
    if (!(l.quantity > 0)) return { error: `"${l.description}" needs a quantity above zero` };
    if (!(l.unitPrice >= 0)) return { error: `"${l.description}" needs a valid price` };
    if (l.pricingType === "AMOUNT" && l.quantity !== was.quantity) return { error: `"${l.description}" is a fixed amount, so only its price can change` };
    if (l.quantity < was.receivedQty) return { error: `${was.receivedQty} of "${l.description}" have already arrived, so the quantity can't go below that` };
  }
  const before = lines.reduce((s, l) => s + r2(l.quantity * l.unitPrice), 0), subtotal = r2(next.reduce((s, l) => s + r2(l.quantity * l.unitPrice), 0));
  const taxAmount = before > 0 ? r2((tax * subtotal) / before) : tax;
  const changed = next.filter(l => { const was = lines.find(x => x.id === l.id)!; return was.quantity !== l.quantity || was.unitPrice !== l.unitPrice; }).map(l => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: r2(l.quantity * l.unitPrice) }));
  return { changed, subtotal, taxAmount, totalAmount: r2(subtotal + taxAmount) };
}

/**
 * Changes an order the supplier already has, and tells them. The two go together: if the supplier can't be
 * reached, the order is put back exactly as it was, so both sides always hold the same version.
 */
export async function reviseOrder(opts: { organizationId: string; actor: { id: string; name: string }; poId: string; revision: Revision; /** Set when someone has just approved a bigger total. */ approvedTotal?: number; /** Said to the supplier with the new version. */ told?: { reason: string | null; summary: string[] } }): Promise<{ status: number; json: unknown }> {
  const { organizationId, actor, poId, revision: v } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { lineItems: { orderBy: LINE_ORDER } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (!LIVE_ORDER.includes(po.status)) return { status: 422, json: { error: po.status === "DRAFT" ? "This order hasn't been sent yet, so just edit it" : "This order can't be changed any more" } };

  const plan = planRevision(po.lineItems.map(l => ({ id: l.id, description: l.description, pricingType: l.pricingType, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), receivedQty: Number(l.receivedQty) })), Number(po.taxAmount), v.lineItems);
  if ("error" in plan) return { status: 422, json: { error: plan.error } };
  const header = {
    ...(v.paymentTerms !== undefined && v.paymentTerms !== (po.paymentTerms ?? "") && { paymentTerms: v.paymentTerms || null }),
    ...(v.deliveryAddress !== undefined && v.deliveryAddress !== (po.deliveryAddress ?? "") && { deliveryAddress: v.deliveryAddress || null }),
    ...(v.notes !== undefined && v.notes !== (po.notes ?? "") && { notes: v.notes || null }),
    ...(v.expectedDelivery !== undefined && v.expectedDelivery?.getTime() !== po.expectedDelivery?.getTime() && { expectedDelivery: v.expectedDelivery }),
  };
  if (plan.changed.length === 0 && Object.keys(header).length === 0) return { status: 422, json: { error: "Nothing has been changed yet" } };

  const saved = await prisma.$transaction(async tx => {
    for (const l of plan.changed) {
      // Goods may be arriving right now: only shrink a line if that still leaves room for what's been received.
      const ok = await tx.purchaseOrderLineItem.updateMany({ where: { id: l.id, purchaseOrderId: po.id, receivedQty: { lte: l.quantity } }, data: { quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal } });
      if (ok.count === 0) throw new Error("RECEIVED_MEANWHILE");
    }
    const moved = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: { in: LIVE_ORDER as never }, changeOrderNumber: po.changeOrderNumber }, data: { ...header, approvedTotal: opts.approvedTotal ?? po.approvedTotal ?? po.totalAmount, ...(plan.changed.length > 0 && { subtotal: plan.subtotal, taxAmount: plan.taxAmount, totalAmount: plan.totalAmount }) } });
    if (moved.count === 0) throw new Error("CHANGED_MEANWHILE");
    return true;
  }).catch(e => { if (e instanceof Error && /MEANWHILE/.test(e.message)) return false; throw e; });
  if (!saved) return { status: 409, json: { error: "This order was updated by someone else just now. Reload the page and try again." } };

  const sent = await sendPurchaseOrder({ poId: po.id, organizationId, actorName: actor.name, actorId: actor.id, isChangeOrder: true, changed: opts.told }).catch(e => { console.error("[po revise] send", errorDetail(e)); return { error: errorMessage(e, "The order couldn't be sent"), status: 502 }; });
  if ("error" in sent) {
    await prisma.$transaction([
      ...po.lineItems.filter(l => plan.changed.some(c => c.id === l.id)).map(l => prisma.purchaseOrderLineItem.update({ where: { id: l.id }, data: { quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal } })),
      prisma.purchaseOrder.update({ where: { id: po.id }, data: { approvedTotal: po.approvedTotal, paymentTerms: po.paymentTerms, deliveryAddress: po.deliveryAddress, notes: po.notes, expectedDelivery: po.expectedDelivery, subtotal: po.subtotal, taxAmount: po.taxAmount, totalAmount: po.totalAmount } }),
    ]);
    return { status: sent.status, json: { error: `The order wasn't changed, because the supplier couldn't be told. ${sent.error}` } };
  }

  // Cutting the quantity to what has arrived finishes the order.
  const lines = await prisma.purchaseOrderLineItem.findMany({ where: { purchaseOrderId: po.id }, select: { quantity: true, receivedQty: true } });
  if (po.status === "PARTIALLY_RECEIVED" && lines.every(l => Number(l.receivedQty) >= Number(l.quantity))) await prisma.$transaction(async tx => { await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "RECEIVED" } }); await markReceipts(tx, po.id, true); });
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "UPDATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { changeOrder: true, changeOrderNumber: sent.changeOrderNumber, fields: Object.keys(header), revisedLines: plan.changed.length, totalBefore: Number(po.totalAmount), totalAfter: plan.totalAmount } });
  if (plan.changed.length > 0) await rematchInvoicesForPo(po.id).catch(e => console.error("[revise] rematch failed:", e));
  return { status: 200, json: { success: true, changeOrderNumber: sent.changeOrderNumber, detail: sent.detail } };
}
