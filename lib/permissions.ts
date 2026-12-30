import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Admins and Procurement change any supplier. Anyone else only the ones assigned to them. */
export async function canEditSupplier(
  profile: { id: string; role: string },
  supplier: { assignedUserId: string | null }
): Promise<boolean> {
  if (profile.role === "ADMIN" || profile.role === "PROCUREMENT") return true;
  return !!supplier.assignedUserId && supplier.assignedUserId === profile.id;
}

/**
 * Extra PurchaseOrder filter for who may see which POs. REQUESTORs only see POs
 * they created or that came from their own requisitions (mirrors how
 * /api/requisitions scopes them); APPROVER, PROCUREMENT and ADMIN see the org.
 */
export async function purchaseOrderScope(authId: string, organizationId: string): Promise<Prisma.PurchaseOrderWhereInput | null> {
  const profile = await prisma.user.findFirst({ where: { authId, organizationId }, select: { id: true, role: true } });
  if (!profile) return null;
  return orderScopeFor(profile);
}

export function orderScopeFor(profile: { id: string; role: string }): Prisma.PurchaseOrderWhereInput {
  if (profile.role !== "REQUESTOR") return {};
  return { OR: [{ createdById: profile.id }, { requisition: { requestorId: profile.id } }] };
}
