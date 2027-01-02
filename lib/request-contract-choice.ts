import type { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { releaseHeldOrders } from "@/lib/intake/release";
import { isDirect } from "@/lib/order-approval";
import { SERVICES_ONLY, WAIVED } from "@/lib/part-quotes";
import { prisma } from "@/lib/prisma";
import { startContracts } from "@/lib/request-contract";
import { IN_APPROVAL } from "@/lib/requisition-status";

// The rules decide which requests need a signed contract. On a single request, Procurement can ask for one the rules didn't,
// and an Admin can let one go ahead without.

const OPEN = [...IN_APPROVAL, "APPROVED", "PO_CREATED"] as const;
/** Something on it is still to be ordered, so a contract can still make a difference. */
export const contractOpen = (r: { status: string; customFieldAnswers?: unknown; purchaseOrders: { status: string }[] }): boolean =>
  !isDirect(r.customFieldAnswers) && (OPEN as readonly string[]).includes(r.status) && (r.status !== "PO_CREATED" || r.purchaseOrders.some(p => p.status === "DRAFT"));

export async function setContract(o: { requisitionId: string; organizationId: string; required: boolean; reason: string; actor: { id: string; name: string; role: string } }): Promise<{ ok: true; sent: number } | { ok: false; status: number; error: string }> {
  const no = (error: string, status = 422) => ({ ok: false as const, status, error });
  const r = await prisma.requisition.findFirst({ where: { id: o.requisitionId, organizationId: o.organizationId }, select: { id: true, requisitionNumber: true, status: true, requireContract: true, customFieldAnswers: true, purchaseOrders: { select: { status: true, supplierId: true } } } });
  if (!r) return no("Not found", 404);
  if (!o.required && o.actor.role !== "ADMIN") return no("Only an Admin can let a request go ahead without a contract", 403);
  if (!o.required && o.reason.length < 3) return no("Say why it doesn't need one. It's kept on the request");
  if (!contractOpen(r)) return no("Everything on this request has already been ordered or stopped", 409);
  const answers = (r.customFieldAnswers ?? {}) as Record<string, Prisma.InputJsonValue>, { [SERVICES_ONLY]: some, [WAIVED]: _before, ...rest } = answers;
  if (r.requireContract === o.required && !(o.required && some)) return no(o.required ? "This request already needs a contract" : "This request doesn't need a contract", 409);
  // Asked for by a person, so it covers everything on the request and not only its services.
  await prisma.requisition.update({ where: { id: r.id }, data: { requireContract: o.required, customFieldAnswers: { ...rest, ...(!o.required && { [WAIVED]: true }) } } });
  await logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "UPDATED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { contractNeeded: o.required, ...(o.reason && { reason: o.reason }) } });
  if (o.required) { await startContracts({ requisitionId: r.id, organizationId: o.organizationId }).catch(e => console.error("[contract] not started:", e)); return { ok: true, sent: 0 }; }
  let sent = 0;
  // Nothing is waiting for a signature any more, so what was only waiting for that goes out.
  for (const supplierId of new Set(r.purchaseOrders.filter(p => p.status === "DRAFT").flatMap(p => (p.supplierId ? [p.supplierId] : [])))) sent += (await releaseHeldOrders({ organizationId: o.organizationId, supplierId, actor: { id: o.actor.id, name: o.actor.name }, because: "waived", requisitionId: r.id })).sent;
  return { ok: true, sent };
}
