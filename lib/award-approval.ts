import type { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { agreedFor, approvalOf, isOver, WITH_APPROVAL } from "@/lib/order-approval";
import { changeApprovers } from "@/lib/order-change";
import { prisma } from "@/lib/prisma";

/**
 * An unsent order that costs more than its request was approved for, usually because the winning quote did. Someone other
 * than the buyer agrees to it first. It's kept as an order change, so it's asked about and decided in the same places.
 */
export async function askAboutHigherOrder(opts: { organizationId: string; actor: { id: string; name: string }; poId: string; origin?: string }): Promise<{ status: number; json: { error?: string; pending?: boolean } }> {
  const { organizationId, actor, poId } = opts;
  const po = await prisma.purchaseOrder.findFirst({ where: { id: poId, organizationId }, select: { id: true, poNumber: true, status: true, supplier: { select: { name: true } }, ...WITH_APPROVAL } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (po.status !== "DRAFT" || !isOver(po) || approvalOf(po) === "given") return { status: 409, json: { error: "This order doesn't need approval any more. Reload the page" } };
  if (approvalOf(po) === "waiting") return { status: 409, json: { error: "Someone has already been asked" } };
  const { people } = await changeApprovers({ organizationId, requestedById: actor.id, purchaseOrderId: po.id, totalAfter: po.totalAmount });
  if (people.length === 0) return { status: 422, json: { error: "This order costs more than was approved, and there's nobody who can agree to it. Ask an Admin to join the workspace first" } };

  const r = po.requisition!, total = Number(po.totalAmount), agreed = agreedFor(po);
  const change = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${po.id} FOR UPDATE`; // two people asking at once ask once
    if (await tx.orderChange.count({ where: { purchaseOrderId: po.id, status: "PENDING" } })) return null;
    return tx.orderChange.create({ data: { organizationId, purchaseOrderId: po.id, revision: { lineItems: [] } as Prisma.InputJsonValue, totalBefore: agreed, totalAfter: po.totalAmount, requestedById: actor.id } });
  });
  if (!change) return { status: 409, json: { error: "Someone has already been asked" } };
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "SUBMITTED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { aboveApproved: true, approved: agreed, total } });
  const link = `${publicBaseUrl(opts.origin)}/purchase-orders/${po.id}`;
  await Promise.all(people.filter(p => p.id !== actor.id).map(p => sendEmail({ to: p.email, subject: `Approval needed: ${po.poNumber} costs more than was approved`, text: `Hello ${p.name},\n\n"${r.title}" (${r.requisitionNumber}) is ready to order${po.supplier ? ` from ${po.supplier.name}` : ""}, but it costs more than was approved.\n\nApproved: ${money(agreed, r.currency)}\nThis order: ${money(total, po.currency)}\n\nNothing is sent until you decide:\n${link}` }).catch(() => {})));
  return { status: 202, json: { pending: true } };
}
