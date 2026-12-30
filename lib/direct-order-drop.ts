import { prisma } from "@/lib/prisma";

/** The request behind an order was turned down or withdrawn, so the order never goes out. */
export async function dropUnsentOrders(requisitionId: string, reason: string): Promise<void> {
  await prisma.purchaseOrder.updateMany({ where: { requisitionId, status: "DRAFT" }, data: { status: "CANCELLED", cancelReason: reason.slice(0, 500) } });
}
