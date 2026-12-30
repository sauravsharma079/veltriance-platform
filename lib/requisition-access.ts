import { canActOnStep } from "@/lib/approval-matrix";

type Step = Parameters<typeof canActOnStep>[0] & { sequence: number; status: string };
type Person = { id: string; role: string };

/** Who may open a request: whoever raised it, the buying team, and anyone who has approved it or may be asked to (or covers for them). */
export function canSeeRequisition(req: { requestorId: string; approvalSteps: Step[] }, user: Person, coveringFor: string[]): boolean {
  return user.role === "ADMIN" || user.role === "PROCUREMENT" || req.requestorId === user.id
    || req.approvalSteps.some(s => canActOnStep(s, user, req.requestorId) || (!!s.approverId && coveringFor.includes(s.approverId)));
}

/** The stage being decided now: every step still pending at the lowest sequence (parallel approvers share one). */
export function currentStage<S extends { sequence: number; status: string }>(steps: S[]): S[] {
  const pending = steps.filter(s => s.status === "PENDING");
  const seq = Math.min(...pending.map(s => s.sequence));
  return pending.filter(s => s.sequence === seq);
}

/** Same rule the approval itself enforces (decideStep), so the buttons show exactly when they'll work. */
export function canDecide(req: { requestorId: string; approvalSteps: Step[] }, user: Person, coveringFor: string[]): boolean {
  if (user.id === req.requestorId) return false; // not even while covering for the approver
  return currentStage(req.approvalSteps).some(s => canActOnStep(s, user, req.requestorId) || (!!s.approverId && coveringFor.includes(s.approverId)));
}
