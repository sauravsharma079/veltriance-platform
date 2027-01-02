import { firstOf } from "@/lib/before-approval";
import { fromRequest } from "@/lib/lines";
import { partQuoted } from "@/lib/part-quotes";

// What a request costs now. Its own total is what its approvers decide on, and stays as it is from then on, because an order
// is checked against it. Once a quote is chosen or an order raised, that's the price people need to see. No database here.

type Bought = { description: string; quantity: unknown; unitPrice: unknown; lineTotal: unknown; unit?: string | null; pricingType?: string | null };
type Order = { status: string; totalAmount: unknown; taxAmount?: unknown; currency: string; _count: { lineItems: number } };
export type Award = { supplierId?: string | null; supplier: string; /** Not approved as a supplier yet, which is what the order is waiting for. */ onboarding: boolean; amount: number; currency: string; lines: Bought[] };
type Request = { status?: string; totalAmount: unknown; taxAmount?: unknown; currency: string; sourcingEventId: string | null; customFieldAnswers?: unknown; purchaseOrders: Order[]; _count: { lineItems: number } };
export type PriceNow = { amount: number; tax: number; currency: string; from: "request" | "quote" | "orders" };

/** What has to be loaded with a request to know this. */
export const ORDERED = { status: true, totalAmount: true, taxAmount: true, currency: true, _count: { select: { lineItems: true } } } as const;
export const WITH_PRICE = { status: true, totalAmount: true, taxAmount: true, currency: true, sourcingEventId: true, customFieldAnswers: true, purchaseOrders: { select: ORDERED }, _count: { select: { lineItems: true } } } as const;

const cents = (n: number) => Math.round(n * 100) / 100;

export function priceNow(r: Request, award?: Award | null): PriceNow {
  const own: PriceNow = { amount: Number(r.totalAmount), tax: Number(r.taxAmount ?? 0), currency: r.currency, from: "request" };
  const live = r.purchaseOrders.filter(o => o.status !== "CANCELLED");
  // Once it has gone to its approvers, the quote's price is the request's own.
  const first = firstOf(r.customFieldAnswers), share = partQuoted(r.customFieldAnswers);
  if (live.length === 0 && award && first) return first.state === "done" ? own : share === null ? { amount: award.amount, tax: 0, currency: award.currency, from: "quote" } : { amount: cents(own.amount - share + award.amount), tax: own.tax, currency: own.currency, from: "quote" };
  if (live.length === 0) return award ? { amount: award.amount, tax: 0, currency: award.currency, from: "quote" } : own;
  // Orders for only some of the items, or in different currencies, don't say what the whole request costs.
  const part = share !== null && r.status !== "PO_CREATED", covered = (!!r.sourcingEventId && !part) || live.reduce((n, o) => n + o._count.lineItems, 0) >= r._count.lineItems;
  if (!covered || live.some(o => o.currency !== live[0].currency)) return own;
  const amount = cents(live.reduce((n, o) => n + Number(o.totalAmount), 0));
  return amount > 0 ? { amount, tax: cents(live.reduce((n, o) => n + Number(o.taxAmount ?? 0), 0)), currency: live[0].currency, from: "orders" } : own;
}

/**
 * How a past request counts when looking for split purchases. `asked` says whether it was a small one: what it asked for, or
 * its real price when it asked for none. `amount` is the most it came to, so ordering it a little cheaper hides nothing.
 */
export function spentOn(r: Request, award?: Award | null): { asked: number; amount: number; currency: string } {
  const own = Number(r.totalAmount), now = priceNow(r, award);
  if (own <= 0) return { asked: now.amount, amount: now.amount, currency: now.currency };
  return { asked: own, amount: now.currency === r.currency ? Math.max(own, now.amount) : own, currency: r.currency };
}

/** For each item on the request, the order or quote line it became. The buyer may have reworded it, so when the two lists are the same length their order settles it. */
export function boughtAs<T extends { description: string }, B extends Bought>(asked: T[], bought: B[]): (B | null)[] {
  const named = asked.map(l => fromRequest(bought, l.description));
  const clear = named.every(Boolean) && new Set(named).size === asked.length;
  return clear || asked.length !== bought.length ? named : asked.map((_, i) => bought[i]);
}
