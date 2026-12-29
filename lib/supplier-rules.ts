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
