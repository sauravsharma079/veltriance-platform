import type { Prisma } from "@prisma/client";
import type { MatchIssue } from "@/lib/invoice-match";

// What a supplier may read. Why we're buying, why they were chosen, what we'd accept and what never reached them stays with the team.

/** The words from a request that go to suppliers, on its quote request and its order: what was asked for, never why. */
export const briefFor = (r: { description: string | null }): string | null => r.description?.trim() || null;

/** Orders a supplier can see: the ones that were sent to them. One cancelled before it went out was never theirs. */
export const SENT_TO_SUPPLIER = { status: { not: "DRAFT" }, NOT: { status: "CANCELLED", issuedAt: null } } satisfies Prisma.PurchaseOrderWhereInput;

/** Why an invoice is on hold, without how far over the order's price we'd have let it go. */
export const issuesForSupplier = (issues: MatchIssue[]): string[] => issues.filter(i => i.blocking).map(i => i.message.replace(/ \([\d.]+% over; [\d.]+% is allowed\)/, ""));
