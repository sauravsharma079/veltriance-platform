import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { validateApiRequest, apiOk, apiErr } from "@/lib/api-auth";
import { cancelOrder } from "@/lib/order-change";
import { sendPurchaseOrder } from "@/lib/po-send";
import { problem } from "@/lib/errors";
type P = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "purchase_orders:read");
  if ("error" in a) return apiErr(a.error, a.status);
  const d = await prisma.purchaseOrder.findFirst({ where:{id,organizationId:a.ctx.organizationId}, include:{supplier:{omit:{portalTokenHash:true}},createdBy:{select:{id:true,name:true}},lineItems:true,requisition:{select:{id:true,requisitionNumber:true,title:true}}} });
  if (!d) return apiErr("Not found", 404); return apiOk(d);
}

const schema = z.object({
  status: z.enum(["SENT", "ACKNOWLEDGED", "CANCELLED", "CLOSED"]).optional(),
  reason: z.string().trim().max(500).optional(),
  supplier_email: z.email().optional(), notes: z.string().trim().max(4000).optional(), payment_terms: z.string().trim().max(100).optional(),
});

/**
 * The same rules as the app: sending really sends, cancelling needs a reason and tells the supplier, and what the
 * supplier already holds can't be rewritten. Receiving is never a status: it comes from a goods receipt.
 */
export async function PATCH(req: NextRequest, { params }: P) {
  const { id } = await params; const a = await validateApiRequest(req, "purchase_orders:write");
  if ("error" in a) return apiErr(a.error, a.status);
  const { organizationId, clientName } = a.ctx;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return apiErr(`${p.error.issues[0]?.path.join(".") || "body"}: ${problem(p.error)}`, 422);
  const { status, reason, ...f } = p.data;
  const e = await prisma.purchaseOrder.findFirst({ where:{id,organizationId}, select:{poNumber:true,status:true} });
  if (!e) return apiErr("Not found", 404);
  const fields = { ...(f.supplier_email && { supplierEmail: f.supplier_email }), ...(f.notes !== undefined && { notes: f.notes || null }), ...(f.payment_terms !== undefined && { paymentTerms: f.payment_terms || null }) };
  const editing = Object.keys(fields).length > 0;
  if (!status && !editing) return apiErr("Nothing to update. Send a status, or fields to change on a draft", 422);
  const log = (action: "UPDATED", details: Record<string, unknown>) => logAudit({ organizationId, userName: clientName, action, entity: "PURCHASE_ORDER", entityId: id, entityLabel: e.poNumber, details });

  if (editing) {
    if (e.status !== "DRAFT") return apiErr("The supplier already has this order, so it can't be edited here. Change it in Veltriance so they get the new version", 422);
    if (status && status !== "SENT") return apiErr("Change the fields and the status in separate requests", 422);
    const saved = await prisma.purchaseOrder.updateMany({ where:{id,status:"DRAFT"}, data: fields });
    if (saved.count === 0) return apiErr("This order was just updated. Read it again and retry", 409);
    await log("UPDATED", { fields: Object.keys(fields) });
  }
  if (status === "SENT") {
    const r = await sendPurchaseOrder({ poId: id, organizationId, actorName: clientName, unsigned: true });
    if ("error" in r) return apiErr(r.error, r.status);
  } else if (status === "CANCELLED") {
    if (!reason || reason.length < 3) return apiErr("A reason is required to cancel an order. The supplier is told it", 422);
    const r = await cancelOrder({ organizationId, actor: { name: clientName }, poId: id, reason });
    if (r.status !== 200) return apiErr(String(r.json.error), r.status);
  } else if (status) {
    const from = status === "ACKNOWLEDGED" ? "SENT" as const : "RECEIVED" as const;
    const moved = await prisma.purchaseOrder.updateMany({ where:{id,status:from}, data:{ status, ...(status === "ACKNOWLEDGED" && { acknowledgedAt: new Date() }) } });
    if (moved.count === 0) return apiErr(`An order has to be ${from} before it can be ${status}. This one is ${e.status}`, 422);
    await log("UPDATED", { status });
  }
  return apiOk(await prisma.purchaseOrder.findUnique({ where:{id}, select:{id:true,poNumber:true,status:true,updatedAt:true} }));
}
