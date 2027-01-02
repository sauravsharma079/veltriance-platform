import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { tellBidders } from "@/lib/sourcing-invites";

/**
 * A request that was out for quotes has been taken back, turned down or cancelled, so nobody should go on quoting for it, and
 * nothing can be ordered from a quote that was already chosen.
 */
export async function closeQuotes(o: { organizationId: string; eventId: string | null; orgName: string; by?: { id: string; name: string }; /** The chosen price and supplier stay on the request, so they may still get the order. */ stillWanted?: boolean }): Promise<void> {
  if (!o.eventId) return;
  const e = await prisma.sourcingEvent.findFirst({ where: { id: o.eventId, organizationId: o.organizationId, awardedPoId: null, status: { not: "CANCELLED" } }, select: { id: true, status: true, eventNumber: true, title: true } });
  if (!e) return;
  const closed = await prisma.sourcingEvent.updateMany({ where: { id: e.id, status: e.status, awardedPoId: null }, data: { status: "CANCELLED" } });
  if (closed.count === 0) return;
  await logAudit({ organizationId: o.organizationId, userId: o.by?.id, userName: o.by?.name ?? "Ocriwa", action: "CANCELLED", entity: "SOURCING", entityId: e.id, entityLabel: `${e.eventNumber} ${e.title}`, details: { transition: "cancel", to: "CANCELLED", withRequest: true } });
  await tellBidders({ eventId: e.id, news: o.stillWanted ? "not-chosen" : "cancelled", orgName: o.orgName });
}
