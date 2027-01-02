import { prisma } from "@/lib/prisma";
import { awardsFor } from "@/lib/request-awards";
import { convert, type Rates } from "@/lib/rates";
import { ORDERED, priceNow } from "@/lib/request-amount";
import { contractNews } from "@/lib/request-contract";
import { journey, type JourneyItem } from "@/lib/requisition-journey";
import { suppliersOn } from "@/lib/decision-facts";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { peopleHere, withAsked } from "@/lib/step-people";

export type Stretch = { key: string; label: string; state: JourneyItem["state"] };
export type HomeRequest = { id: string; number: string; title: string; category: string | null; requester: string; at: Date; amount: number; currency: string;
  /** Where it is now, and who has it. */ now: string; detail: string | null; holder: string | null; state: JourneyItem["state"]; stretches: Stretch[] };

const SUPPLIER = { select: { id: true, name: true, status: true, portalInvitedAt: true, portalSubmittedAt: true, approvedAt: true } } as const;
const PARTS: [string, string, (i: JourneyItem) => boolean][] = [
  ["approval", "Approval", i => !!i.timed], ["quotes", "Quotes", i => i.key === "quotes"], ["supplier", "Supplier onboarding", i => i.key.startsWith("onboard")],
  ["contract", "Contract", i => i.key === "contract"], ["order", "Order", i => i.key === "order" || i.stage === "order"], ["delivery", "Delivery", i => i.key === "delivery"],
];

/** The steps of one request as a few stretches, in order. Only the parts it really goes through. Pure. */
export function stretchesOf(items: JourneyItem[]): Stretch[] {
  const at = (is: (i: JourneyItem) => boolean) => items.findIndex(is);
  // In the order they happen on this request. Older ones were approved before they went out for quotes.
  return [...PARTS].sort((a, b) => at(a[2]) - at(b[2])).flatMap(([key, label, is]) => {
    const mine = items.filter(is);
    if (!mine.length) return [];
    const state = mine.some(i => i.state === "stopped") ? "stopped" : mine.every(i => i.state === "done") ? "done" : mine.some(i => i.state === "now" || i.state === "done") ? "now" : "next";
    return [{ key, label, state }];
  });
}
/** The step to name: what has stopped it, or what it's waiting for, or the last thing that happened. Pure. */
export const stepNow = (items: JourneyItem[]) => items.find(i => i.state === "stopped") ?? items.find(i => i.state === "now") ?? items.findLast(i => i.state === "done") ?? items[0];

/** The newest requests for the home page: someone's own, or for the buying team everyone's when they have none themselves. */
export async function homeRequests(organizationId: string, me: string, buyer: boolean, show: { currency: string; rates: Rates }, take = 5): Promise<{ own: boolean; rows: HomeRequest[] }> {
  const load = (requestorId?: string) => prisma.requisition.findMany({
    where: { organizationId, ...(requestorId && { requestorId }) }, orderBy: { createdAt: "desc" }, take,
    include: {
      requestor: { select: { name: true } }, lineItems: { select: { id: true, itemType: true, supplierId: true, supplier: SUPPLIER } }, approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } },
      purchaseOrders: { select: { id: true, poNumber: true, expectedDelivery: true, supplierId: true, lineItems: { select: { itemType: true } }, ...ORDERED, changes: WITH_APPROVAL.changes, supplier: SUPPLIER }, orderBy: { createdAt: "asc" } }, _count: { select: { lineItems: true } },
    },
  });
  let own = true, list = await load(me);
  if (!list.length && buyer) { own = false; list = await load(); }
  const events = list.flatMap(r => (r.sourcingEventId && r.status !== "PO_CREATED" ? [r.sourcingEventId] : []));
  const [here, awards, contracts, quotes] = await Promise.all([
    peopleHere(organizationId), awardsFor(organizationId, list), Promise.all(list.map(r => contractNews(organizationId, r))),
    events.length ? prisma.sourcingEvent.findMany({ where: { organizationId, id: { in: events } }, select: { id: true, status: true, deadline: true, invites: { select: { status: true } } } }) : [],
  ]);
  return { own, rows: list.map((r, n) => {
    const award = awards.get(r.id) ?? null, e = quotes.find(q => q.id === r.sourcingEventId), price = priceNow(r, award), shown = convert(price.amount, price.currency, show.currency, show.rates);
    const items = journey({ ...r, approvalSteps: withAsked(r.approvalSteps, here, { id: r.requestorId, name: r.requestor.name }), suppliers: suppliersOn([...r.lineItems, ...r.purchaseOrders]), award, contract: contracts[n], quotes: e && { status: e.status, asked: e.invites.length, received: e.invites.filter(i => i.status === "SUBMITTED").length, due: e.deadline } }, { orders: false, sourcing: false });
    const at = stepNow(items);
    return { id: r.id, number: r.requisitionNumber, title: r.title, category: r.category, requester: r.requestor.name, at: r.submittedAt ?? r.createdAt, amount: shown ?? price.amount, currency: shown === null ? price.currency : show.currency, now: at.title, detail: at.detail ?? null, holder: at.state === "now" ? at.holder?.name ?? null : null, state: at.state, stretches: stretchesOf(items) };
  }) };
}
