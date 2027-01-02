import { firstOf } from "@/lib/before-approval";
import { day, money, whose } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import type { BriefFact } from "@/lib/request-brief";

// Quotes and the supplier are settled before anyone approves a request, so its approvers are told how that went.

/** How the chosen quote compares with the others. Pure. */
export function comparison(bids: { id: string; total: number }[], chosen: string | null | undefined, currency: string): BriefFact[] {
  const won = bids.find(b => b.id === chosen);
  if (!won) return [];
  const lower = bids.filter(b => b.total < won.total);
  return [bids.length === 1 ? { warn: true, text: "Only one supplier quoted." } : lower.length ? { warn: true, text: `${lower.length} of ${bids.length} quotes ${lower.length === 1 ? "was" : "were"} lower. The lowest was ${money(Math.min(...lower.map(b => b.total)), currency)}.` } : { warn: false, text: `The lowest of ${bids.length} quotes.` }];
}

type Req = { id: string; organizationId: string; sourcingEventId: string | null; totalAmount: unknown; currency: string; customFieldAnswers?: unknown };
export async function quoteFacts(r: Req): Promise<BriefFact[]> {
  const first = firstOf(r.customFieldAnswers);
  if (first?.state !== "done") return [];
  const [event, fresh] = await Promise.all([
    first.quoted && r.sourcingEventId ? prisma.sourcingEvent.findFirst({ where: { id: r.sourcingEventId, organizationId: r.organizationId }, select: { currency: true, awardReason: true, awardedInviteId: true, invites: { where: { status: "SUBMITTED" }, select: { id: true, name: true, bid: { select: { totalAmount: true } } } } } }) : null,
    prisma.requisition.findUnique({ where: { id: r.id }, select: { submittedAt: true, lineItems: { select: { supplier: { select: { id: true, name: true, status: true, approvedAt: true } } } } } }),
  ]);
  const won = event?.invites.find(i => i.id === event.awardedInviteId), asked = first.asked ?? 0, total = Number(r.totalAmount), same = (first.askedIn ?? r.currency) === r.currency;
  const added = [...new Map((fresh?.lineItems ?? []).flatMap(l => (l.supplier?.status === "ACTIVE" && l.supplier.approvedAt && fresh!.submittedAt && l.supplier.approvedAt > fresh!.submittedAt ? [[l.supplier.id, l.supplier] as const] : []))).values()];
  return [
    ...(first.calledOff ? [{ warn: true, text: "The request for quotes was cancelled, so no other supplier has quoted on this." }] : []),
    ...(won ? [{ warn: false, text: `The price comes from ${whose(won.name)} quote.` }] : []),
    ...(event ? comparison(event.invites.flatMap(i => (i.bid ? [{ id: i.id, total: Number(i.bid.totalAmount) }] : [])), event.awardedInviteId, event.currency) : []),
    ...(won && asked > 0 && (!same || Math.round(asked * 100) !== Math.round(total * 100)) ? [{ warn: same && total > asked, text: same ? `${money(Math.abs(total - asked), r.currency)} ${total > asked ? "more" : "less"} than was asked for.` : `${money(asked, first.askedIn!)} was asked for.` }] : []),
    ...(event?.awardReason ? [{ warn: false, text: `Why they were chosen: ${event.awardReason}` }] : []),
    ...added.map(s => ({ warn: false, text: `${s.name} is a new supplier, approved on ${day(s.approvedAt!)}.` })),
  ];
}
