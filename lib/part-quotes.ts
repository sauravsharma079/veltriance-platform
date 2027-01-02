// A request can name a supplier for some items and ask Procurement to find one for the others. Only the
// others go out for quotes, and the whole of it is approved together once one is chosen. No database, so pages can use it too.

/** Kept beside the answers: what the items out for quotes were asked for, and then what the chosen quote came to. Never shown. */
export const PART_QUOTED = "_partQuoted";
export function partQuoted(answers: unknown): number | null {
  const v = (answers as Record<string, unknown> | null | undefined)?.[PART_QUOTED];
  return typeof v === "number" ? v : null;
}
/** Who to buy it from, or what it costs, isn't settled. */
export const needsQuote = (l: { supplierId?: string | null; lineTotal: unknown }): boolean => !l.supplierId || !(Number(l.lineTotal) > 0);

/** Kept beside the answers when a contract is asked for because the services are large. Goods on the same request don't wait for one. */
export const SERVICES_ONLY = "_contractForServices";
export const contractOnlyForServices = (answers: unknown): boolean => (answers as Record<string, unknown> | null | undefined)?.[SERVICES_ONLY] === true;

/** Kept beside the answers when an Admin let it go ahead without a contract. One already being written isn't part of this request any more. */
export const WAIVED = "_contractWaived";

/** Kept beside the answers when a policy or budget flagged it: what they had said themselves, so taking it back removes only the rest. */
export const FLAGGED = "_flagged";
export type Flagged = { own: boolean; said: string | null };

const cents = (n: number) => Math.round(n * 100) / 100;
/** What to keep on a request when it's submitted. */
export function keptOn(plan: { decision: { requireSourcing: boolean }; quoteAll: boolean; contractForServices: boolean }, lines: { lineTotal: unknown; taxAmount?: unknown; /** Someone is chosen, on file or new. */ chosen: boolean }[]): Record<string, number | true> {
  const open = lines.filter(l => needsQuote({ supplierId: l.chosen ? "chosen" : null, lineTotal: l.lineTotal }));
  const part = plan.decision.requireSourcing && !plan.quoteAll && open.length > 0 && open.length < lines.length;
  return { ...(part && { [PART_QUOTED]: cents(open.reduce((n, l) => n + Number(l.lineTotal) + Number(l.taxAmount ?? 0), 0)) }), ...(plan.contractForServices && { [SERVICES_ONLY]: true as const }) };
}
