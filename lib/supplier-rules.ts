import type { Tone } from "@/lib/requisition-status";

export const SUPPLIER_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING_APPROVAL: { label: "Onboarding", tone: "waiting" },
  ACTIVE: { label: "Approved", tone: "good" },
  BLOCKED: { label: "Blocked", tone: "bad" },
  INACTIVE: { label: "Not in use", tone: "quiet" },
};
export const RISK_WORDS: Record<string, { label: string; tone: Tone }> = {
  LOW: { label: "Low risk", tone: "good" }, MEDIUM: { label: "Medium risk", tone: "waiting" }, HIGH: { label: "High risk", tone: "bad" }, CRITICAL: { label: "Critical risk", tone: "bad" },
};
export const DOC_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "To check", tone: "waiting" }, VERIFIED: { label: "Accepted", tone: "good" }, REJECTED: { label: "Rejected", tone: "bad" }, EXPIRED: { label: "Expired", tone: "bad" },
};

export type SupplierMove = "ACTIVE" | "PENDING_APPROVAL" | "BLOCKED" | "INACTIVE";

/** Pure: why a supplier can't be moved to `to`, or null if it can. `missing` is how much onboarding is still outstanding. */
export function moveProblem(s: { status: string; onboardingStage: string | null; sanctionsConfirmed: boolean }, to: SupplierMove, opts: { reason: string; missing: number }): string | null {
  if (s.status === to) return `This supplier is already ${SUPPLIER_STATUS[to].label.toLowerCase()}`;
  if (to === "ACTIVE" || to === "PENDING_APPROVAL") {
    if (s.sanctionsConfirmed) return "There's a confirmed sanctions match on this supplier. That has to be cleared first";
  }
  if (to === "ACTIVE") {
    if (s.status === "BLOCKED") return "A blocked supplier goes back through review before it can be used again";
    if (s.status === "INACTIVE" && s.onboardingStage !== "ACTIVE") return "This supplier was never approved, so it has to go through review first";
    if (s.status === "PENDING_APPROVAL" && opts.missing > 0) return `Onboarding isn't finished: ${opts.missing} thing${opts.missing === 1 ? " is" : "s are"} still needed`;
    return null;
  }
  if (to === "INACTIVE" && s.status === "BLOCKED") return "This supplier is blocked, which already stops anyone using it";
  if (opts.reason.trim().length < 3) return "Please say why";
  return null;
}

type Bank = { bankName: string | null; bankAccountNumber: string | null; bankRoutingNumber: string | null };
type Profile = { bankName: string | null; accountNumber: string | null; iban: string | null; ifscCode: string | null; routingNumber: string | null; bsb: string | null; swiftCode: string | null; beneficiaryName: string | null };

/** Pure: the one account we pay. What's approved on screen and what's sent to the ERP both come from here. */
export function bankAccount(s: Bank, p: Profile | null | undefined): { name: string | null; number: string; routing: string | null; holder: string | null } | null {
  const own = p?.iban || p?.accountNumber;
  if (p && own) return { name: p.bankName || null, number: own, routing: p.ifscCode || p.routingNumber || p.bsb || p.swiftCode || null, holder: p.beneficiaryName || null };
  return s.bankAccountNumber ? { name: s.bankName, number: s.bankAccountNumber, routing: s.bankRoutingNumber, holder: null } : null;
}

export type Vouched = { bankChangedById: string | null; bankChangedByName: string | null; contactChangedById: string | null; contactChangedByName: string | null; contactChangedAt: Date | null };

/** Pure: what this person did to the supplier that a second person has to check, or null if they may approve it themselves. */
export function ownChange(s: Vouched, actorId: string): "bank" | "email" | null {
  return s.bankChangedById === actorId ? "bank" : s.contactChangedAt && s.contactChangedById === actorId ? "email" : null;
}

/** Pure: why this person can't approve the supplier, or null if they can. Whoever could have steered the money needs a second pair of eyes. */
export function secondPersonProblem(s: Vouched, actorId: string | undefined): string | null {
  if (actorId) {
    const own = ownChange(s, actorId);
    return own && `You ${own === "bank" ? "entered this supplier's bank details" : "changed this supplier's contact email"}, so someone else in Procurement or an Admin has to approve them`;
  }
  // Another system can't show that a second person looked.
  if (s.bankChangedById) return `${s.bankChangedByName ?? "A colleague"} entered this supplier's bank details, so someone else has to approve them in the app`;
  return s.contactChangedAt ? `${s.contactChangedByName ?? "A colleague"} changed this supplier's contact email, so someone else has to approve them in the app` : null;
}

type Contact = { contactEmail: string | null; contactChangedById: string | null; contactChangedAt: Date | null; contactChangedFrom: string | null; bankChangedById: string | null; bankChangedAt: Date | null };
/**
 * Pure: what changing the contact email to `to` means for approval. `stamp` is what to remember about it, and `untrusted` says
 * the bank details came in through an address a colleague had put there and that is now being replaced, so they have to be given again.
 * `since` is when that address was put there, if it's the one being replaced.
 */
export function contactChange(s: Contact, actor: { id?: string; name: string }, to: string | null, now = new Date()) {
  const was = s.contactEmail?.toLowerCase() ?? null, open = !!s.contactChangedAt;
  if (to === was || (!was && !open)) return { stamp: {}, untrusted: false, since: null }; // a first address isn't a change
  const back = open && to === s.contactChangedFrom, same = open && !!actor.id && s.contactChangedById === actor.id;
  const since = open && (back || !same) ? s.contactChangedAt : null, untrusted = !!since && !!s.bankChangedAt && s.bankChangedAt > since && !s.bankChangedById;
  const stamp = back ? { contactChangedById: null, contactChangedByName: null, contactChangedAt: null, contactChangedFrom: null }
    // Someone changing it twice keeps the first date, so nothing entered in between is forgotten.
    : { contactChangedById: actor.id ?? null, contactChangedByName: actor.name, contactChangedAt: same ? s.contactChangedAt : now, contactChangedFrom: open ? s.contactChangedFrom : was };
  return { stamp, untrusted, since };
}

/** Pure: what someone may do with one supplier. Everyone in the workspace can see that a supplier exists and how to reach them. */
export function supplierRights(user: { id: string; role: string }, s: { requestedById: string | null; status: string }, canEdit: boolean) {
  const manage = user.role === "PROCUREMENT" || user.role === "ADMIN";
  const mine = s.requestedById === user.id;
  return {
    manage,                                                          // approve, block, accept documents, confirm sanctions
    edit: manage || canEdit,                                         // change details
    work: manage || canEdit || (mine && s.status === "PENDING_APPROVAL"), // help them through onboarding
    insight: manage || canEdit || mine || user.role === "APPROVER",  // see risk and documents
  };
}
