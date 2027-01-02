import type { Prisma } from "@prisma/client";
import { withNumber } from "@/lib/numbering";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { dueAfterGoods, isService, LINE_ORDER } from "@/lib/lines";
import { sendEmail } from "@/lib/email";
import { rematchInvoicesForPo } from "@/lib/invoicing";
import { canVoid, tooMuchBilled } from "@/lib/receipts";

export type Result = { status: number; json: unknown };
export const RECEIVABLE = ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"];
const num = (d: { toString(): string } | null | undefined) => (d == null ? 0 : Number(d.toString()));
const c = (n: number) => Math.round(n * 100);
const dec = (cents: number) => (cents / 100).toFixed(2); // exact decimal string for Prisma

class ConflictError extends Error {}

/** One delivery or correction at a time on an order, so the order and its receipts never disagree. */
const holdOrder = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`;
/** Only the receipt that finished the order says it was fully received. */
export async function markReceipts(tx: Prisma.TransactionClient, purchaseOrderId: string, complete: boolean) {
  await tx.goodsReceipt.updateMany({ where: { purchaseOrderId, complete: true }, data: { complete: false } });
  const last = complete ? await tx.goodsReceipt.findFirst({ where: { purchaseOrderId, voidedAt: null, lines: { some: { quantityAccepted: { gt: 0 } } } }, orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }], select: { id: true } }) : null;
  if (last) await tx.goodsReceipt.update({ where: { id: last.id }, data: { complete: true } });
}

export type ReceiptLineInput = { poLineId: string; accepted: number; rejected?: number; reason?: string };

/**
 * Records what actually arrived against a purchase order. Accepted goods count as received (and
 * become invoiceable); rejected goods are recorded with a reason but never counted. The received
 * quantity can never exceed what was ordered, even if two people post a receipt at the same moment:
 * each line is advanced with a conditional update inside a transaction, and a losing race rolls the
 * whole receipt back.
 */
export async function postReceipt(opts: {
  organizationId: string; actor: { id: string; name: string }; purchaseOrderId: string;
  lines: ReceiptLineInput[]; deliveryNote?: string; notes?: string; receivedAt?: Date;
}): Promise<Result> {
  const po = await prisma.purchaseOrder.findFirst({ where: { id: opts.purchaseOrderId, organizationId: opts.organizationId }, include: { lineItems: { orderBy: LINE_ORDER } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (!RECEIVABLE.includes(po.status)) return { status: 422, json: { error: po.status === "RECEIVED" ? "Everything on this purchase order has already been received." : `Deliveries and finished work can only be recorded on an order the supplier has. This one is ${po.status.toLowerCase()}.` } };

  const byId = new Map(po.lineItems.map(l => [l.id, l]));
  const seen = new Set<string>();
  const lines = opts.lines.filter(l => (l.accepted ?? 0) > 0 || (l.rejected ?? 0) > 0);
  if (lines.length === 0) return { status: 422, json: { error: "Enter a quantity for at least one line" } };
  for (const l of lines) {
    const pl = byId.get(l.poLineId);
    if (!pl) return { status: 422, json: { error: "One of the lines isn't on this purchase order" } };
    if (seen.has(l.poLineId)) return { status: 422, json: { error: "A line appears twice" } };
    seen.add(l.poLineId);
    if (!Number.isFinite(l.accepted) || l.accepted < 0 || (l.rejected ?? 0) < 0) return { status: 422, json: { error: "Quantities can't be negative" } };
    if ((l.rejected ?? 0) > 0 && !(l.reason ?? "").trim()) return { status: 422, json: { error: `Say why "${pl.description}" ${isService(pl) ? "wasn't accepted" : "was rejected"}` } };
    const remaining = c(num(pl.quantity)) - c(num(pl.receivedQty));
    if (c(l.accepted) > remaining) return { status: 422, json: { error: `"${pl.description}": you're accepting ${l.accepted} but only ${remaining / 100} is still outstanding (ordered ${num(pl.quantity)}, already received ${num(pl.receivedQty)}).` } };
  }

  let receipt;
  try {
    receipt = await withNumber("RECEIPT", opts.organizationId, receiptNumber => prisma.$transaction(async tx => {
      await holdOrder(tx, po.id);
      const created = await tx.goodsReceipt.create({
        data: {
          organizationId: opts.organizationId, receiptNumber, purchaseOrderId: po.id, receivedById: opts.actor.id,
          receivedAt: opts.receivedAt ?? new Date(), deliveryNote: opts.deliveryNote?.trim() || null, notes: opts.notes?.trim() || null,
          lines: { create: lines.map(l => ({ poLineId: l.poLineId, quantityAccepted: dec(c(l.accepted)), quantityRejected: dec(c(l.rejected ?? 0)), rejectionReason: (l.rejected ?? 0) > 0 ? l.reason!.trim() : null })) },
        },
      });
      for (const l of lines) {
        if (c(l.accepted) === 0) continue;
        const ordered = c(num(byId.get(l.poLineId)!.quantity));
        // Only advance if there's still room *right now* — this is what makes concurrent receipts safe.
        const advanced = await tx.purchaseOrderLineItem.updateMany({
          where: { id: l.poLineId, purchaseOrderId: po.id, receivedQty: { lte: dec(ordered - c(l.accepted)) } },
          data: { receivedQty: { increment: dec(c(l.accepted)) } },
        });
        if (advanced.count === 0) throw new ConflictError();
      }
      const now = await tx.purchaseOrderLineItem.findMany({ where: { purchaseOrderId: po.id }, select: { quantity: true, receivedQty: true, itemType: true, startDate: true, endDate: true } });
      const complete = now.every(l => c(num(l.receivedQty)) >= c(num(l.quantity)));
      const any = now.some(l => c(num(l.receivedQty)) > 0);
      // With the goods in, the order is waiting for its work, which is due when that ends. Whoever asked is asked again then.
      const later = complete ? null : dueAfterGoods(now, po.expectedDelivery);
      const stillOpen = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: { in: RECEIVABLE as never } }, data: { status: complete ? "RECEIVED" : any ? "PARTIALLY_RECEIVED" : po.status, ...(later && { expectedDelivery: later, receiptPromptedAt: null }) } });
      if (stillOpen.count === 0) throw new ConflictError("closed");
      await markReceipts(tx, po.id, complete);
      return { ...created, complete, poStatus: complete ? "RECEIVED" : any ? "PARTIALLY_RECEIVED" : po.status };
    }));
  } catch (e) {
    if (e instanceof ConflictError && e.message === "closed") return { status: 409, json: { error: "This order was cancelled or closed just now, so the delivery wasn't recorded. Reload to see the latest." } };
    if (e instanceof ConflictError) return { status: 409, json: { error: "Someone else just recorded a receipt for this order and it would now exceed the quantity ordered. Reload to see the latest figures." } };
    throw e;
  }

  await logAudit({ organizationId: opts.organizationId, userId: opts.actor.id, userName: opts.actor.name, action: "CREATED", entity: "GOODS_RECEIPT", entityId: receipt.id, entityLabel: `${receipt.receiptNumber} for ${po.poNumber}`, details: { lines: lines.length, poStatus: receipt.poStatus } });
  // Newly received goods may clear invoices that were held as "not received".
  const rematch = await rematchInvoicesForPo(po.id);
  return { status: 201, json: { receipt, poStatus: receipt.poStatus, invoicesRechecked: rematch.checked, invoicesNowClear: rematch.nowClear } };
}

class BilledError extends Error {}

/**
 * Takes back a receipt that was recorded by mistake. It keeps its number and stays on record as voided, and what it counted is
 * outstanding again. Refused once an invoice approved for payment rests on it: the money would then be for goods nobody has.
 */
export async function voidReceipt(opts: { organizationId: string; actor: { id: string; name: string; role: string }; receiptId: string; reason: string }): Promise<Result> {
  const { organizationId, actor, reason } = opts;
  const r = await prisma.goodsReceipt.findFirst({ where: { id: opts.receiptId, organizationId }, include: { lines: true, receivedBy: { select: { id: true, name: true, email: true } }, purchaseOrder: { select: { id: true, poNumber: true, status: true, requisition: { select: { requestor: { select: { id: true, name: true, email: true } } } } } }, organization: { select: { name: true, matchQtyTolerancePct: true } } } });
  if (!r) return { status: 404, json: { error: "Not found" } };
  const po = r.purchaseOrder, no = canVoid({ voidedAt: r.voidedAt, orderStatus: po.status, receivedById: r.receivedById }, actor);
  if (no) return { status: r.voidedAt ? 409 : no.who ? 403 : 422, json: { error: no.why } };

  let poStatus = po.status as string;
  try {
    await prisma.$transaction(async tx => {
      await holdOrder(tx, po.id);
      const taken = await tx.goodsReceipt.updateMany({ where: { id: r.id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actor.id, voidReason: reason, complete: false } });
      if (taken.count === 0) throw new ConflictError();
      for (const l of r.lines) {
        if (c(num(l.quantityAccepted)) === 0) continue;
        const back = await tx.purchaseOrderLineItem.updateMany({ where: { id: l.poLineId, purchaseOrderId: po.id, receivedQty: { gte: l.quantityAccepted } }, data: { receivedQty: { decrement: l.quantityAccepted } } });
        if (back.count === 0) throw new ConflictError();
      }
      const [now, order, billed] = await Promise.all([
        tx.purchaseOrderLineItem.findMany({ where: { purchaseOrderId: po.id }, select: { id: true, quantity: true, receivedQty: true } }),
        tx.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, select: { status: true, acknowledgedAt: true } }),
        tx.invoice.findMany({ where: { purchaseOrderId: po.id, status: { in: ["APPROVED", "PAID"] } }, select: { invoiceNumber: true, lines: { select: { poLineId: true, quantity: true } } } }),
      ]);
      const over = tooMuchBilled(now.map(l => ({ id: l.id, received: num(l.receivedQty) })), billed.map(i => ({ number: i.invoiceNumber, lines: i.lines.map(l => ({ poLineId: l.poLineId, quantity: num(l.quantity) })) })), r.organization.matchQtyTolerancePct, r.lines.filter(l => num(l.quantityAccepted) > 0).map(l => l.poLineId));
      if (over.length) throw new BilledError(over.join(" and "));
      const complete = now.every(l => c(num(l.receivedQty)) >= c(num(l.quantity))), any = now.some(l => c(num(l.receivedQty)) > 0);
      poStatus = complete ? "RECEIVED" : any ? "PARTIALLY_RECEIVED" : order.acknowledgedAt ? "ACKNOWLEDGED" : "SENT";
      // Whoever asked for it is asked again whether it came.
      const moved = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: { in: [...RECEIVABLE, "RECEIVED"] as never } }, data: { status: poStatus as never, ...(!complete && { receiptPromptedAt: null }) } });
      if (moved.count === 0) throw new ConflictError();
      await markReceipts(tx, po.id, complete);
    });
  } catch (e) {
    if (e instanceof BilledError) return { status: 422, json: { error: `Invoice ${e.message} is already approved for payment and depends on this receipt, so it can't be voided` } };
    if (e instanceof ConflictError) return { status: 409, json: { error: "This receipt or its order was changed by someone else just now. Reload the page to see the latest" } };
    throw e;
  }
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "CANCELLED", entity: "GOODS_RECEIPT", entityId: r.id, entityLabel: `${r.receiptNumber} for ${po.poNumber}`, details: { voided: true, reason, poStatus } });
  // Invoices that were waiting to be paid on the strength of it go back on hold.
  await rematchInvoicesForPo(po.id).catch(e => console.error("[receipt] invoices not checked again:", e));
  const tell = [r.receivedBy, po.requisition?.requestor].filter((p, i, all): p is NonNullable<typeof p> => !!p && p.id !== actor.id && all.findIndex(x => x?.id === p.id) === i);
  await Promise.all(tell.map(p => sendEmail({ to: p.email, subject: `Receipt ${r.receiptNumber} was voided`, text: `Hello ${p.name},\n\n${actor.name} voided receipt ${r.receiptNumber} for order ${po.poNumber}, so what it recorded counts as not received.\n\nReason: ${reason}\n\nIf it did arrive, record it again from Inventory.\n\n${r.organization.name}` }).catch(() => {})));
  return { status: 200, json: { ok: true, poStatus } };
}

/** Whether the order is this person's to deal with: to record what arrives, ask for a change or cancel it. Procurement and Admins, and whoever created it or asked for it. */
export async function mayReceive(actor: { id: string; role: string }, po: { createdById: string; requisitionId: string | null }): Promise<boolean> {
  if (actor.role === "ADMIN" || actor.role === "PROCUREMENT") return true;
  if (po.createdById === actor.id) return true;
  if (!po.requisitionId) return false;
  const req = await prisma.requisition.findUnique({ where: { id: po.requisitionId }, select: { requestorId: true } });
  return req?.requestorId === actor.id;
}
