import { canActOnStep } from "@/lib/approval-matrix";

type Step = Parameters<typeof canActOnStep>[0] & { sequence: number; status: string };
type Person = { id: string; role: string };

/** Who may open a request: whoever raised it, the buying team, anyone kept informed by a rule, and anyone who has approved it or may be asked to (or covers for them). */
export function canSeeRequisition(req: { requestorId: string; approvalSteps: Step[]; watchers?: { userId: string }[] }, user: Person, coveringFor: string[]): boolean {
  return user.role === "ADMIN" || user.role === "PROCUREMENT" || req.requestorId === user.id || !!req.watchers?.some(w => w.userId === user.id)
    || req.approvalSteps.some(s => canActOnStep(s, user, req.requestorId) || (!!s.approverId && coveringFor.includes(s.approverId)));
}

/** The stage being decided now: every step still pending at the lowest sequence (reviews side by side share one). */
export function currentStage<S extends { sequence: number; status: string }>(steps: S[]): S[] {
  const pending = steps.filter(s => s.status === "PENDING");
  const seq = Math.min(...pending.map(s => s.sequence));
  return pending.filter(s => s.sequence === seq);
}

/**
 * The step this person would be deciding, when several reviews are open at once: their own first, then one they're covering,
 * then one open to their role. An Admin stepping in for someone else comes last.
 */
export function stepFor<S extends Step>(stage: S[], user: Person, requestorId: string, coveringFor: string[]): S | undefined {
  const can = stage.filter(s => canActOnStep(s, user, requestorId));
  return can.find(s => s.approverId === user.id) ?? stage.find(s => s.approverId && coveringFor.includes(s.approverId)) ?? can.find(s => !s.approverId) ?? can[0];
}

/** Same rule the approval itself enforces (decideStep), so the buttons show exactly when they'll work. */
export function canDecide(req: { requestorId: string; approvalSteps: Step[] }, user: Person, coveringFor: string[]): boolean {
  if (user.id === req.requestorId) return false; // not even while covering for the approver
  return currentStage(req.approvalSteps).some(s => canActOnStep(s, user, req.requestorId) || (!!s.approverId && coveringFor.includes(s.approverId)));
}
