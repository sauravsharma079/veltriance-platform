import { prisma } from "@/lib/prisma";
import { partQuoted } from "@/lib/part-quotes";
import type { Award } from "@/lib/request-amount";

/** Quotes that were chosen but haven't become an order yet, usually because the supplier is still being onboarded. By request. */
export async function awardsFor(organizationId: string, requests: { id: string; sourcingEventId: string | null; customFieldAnswers?: unknown; purchaseOrders: { status: string }[] }[]): Promise<Map<string, Award>> {
  const waiting = requests.filter(r => r.sourcingEventId && (r.purchaseOrders.length === 0 || partQuoted(r.customFieldAnswers) !== null));
  if (waiting.length === 0) return new Map();
  const events = await prisma.sourcingEvent.findMany({
    where: { organizationId, id: { in: waiting.map(r => r.sourcingEventId!) }, status: "AWARDED", awardedInviteId: { not: null }, awardedPoId: null },
    select: { id: true, currency: true, awardedInviteId: true, items: { orderBy: { sequence: "asc" }, select: { id: true, description: true, quantity: true, unit: true } }, invites: { where: { status: "SUBMITTED" }, select: { id: true, name: true, supplier: { select: { id: true, status: true } }, bid: { select: { totalAmount: true, lines: { select: { itemId: true, unitPrice: true } } } } } } },
  });
  return new Map(events.flatMap(e => {
    const won = e.invites.find(i => i.id === e.awardedInviteId), request = waiting.find(r => r.sourcingEventId === e.id);
    if (!won?.bid || !request) return [];
    const lines = e.items.map(it => { const unitPrice = Number(won.bid!.lines.find(l => l.itemId === it.id)?.unitPrice ?? 0); return { description: it.description, quantity: Number(it.quantity), unit: it.unit, unitPrice, lineTotal: Math.round(unitPrice * Number(it.quantity) * 100) / 100 }; });
    return [[request.id, { supplierId: won.supplier?.id, supplier: won.name, onboarding: won.supplier?.status !== "ACTIVE", amount: Number(won.bid.totalAmount), currency: e.currency, lines }] as [string, Award]];
  }));
}
