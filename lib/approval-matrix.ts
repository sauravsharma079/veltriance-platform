import { ApprovalStepType, RequisitionStatus } from "@prisma/client";
import { arrange, branchesOf, inTurn } from "@/lib/approval-branches";
import { RULE_MODULES } from "@/lib/approval-rule-schema";
import { prisma } from "@/lib/prisma";
import { peopleIn } from "@/lib/request-rules";
import { applies, noFacts, type Facts } from "@/lib/rule-conditions";
import { NOT_DEACTIVATED } from "@/lib/user-status";

const STATUS_FOR_STEP: Record<ApprovalStepType, RequisitionStatus> = {
  [ApprovalStepType.MANAGER]: RequisitionStatus.MANAGER_APPROVAL,
  [ApprovalStepType.DIRECTOR]: RequisitionStatus.DIRECTOR_APPROVAL,
  [ApprovalStepType.PROCUREMENT]: RequisitionStatus.PROCUREMENT_REVIEW,
  [ApprovalStepType.FINANCE]: RequisitionStatus.FINANCE_APPROVAL,
  [ApprovalStepType.CUSTOM]: RequisitionStatus.SUBMITTED,
};
/** Pure: the status of a request whose next open steps are these. People chosen by name, or several reviews at once, aren't "with" any one team. */
export function statusAt(steps: { sequence: number; stepType: ApprovalStepType; stepLabel: string | null }[]): RequisitionStatus {
  const next = inTurn(steps)[0];
  if (!next) return RequisitionStatus.APPROVED;
  return branchesOf(next).length > 1 ? RequisitionStatus.SUBMITTED : STATUS_FOR_STEP[next[0].stepType];
}

export type ApprovalStepDef = {
  stepType: ApprovalStepType;
  stepLabel: string | null;
  sequence: number;
  assignedUserId: string | null;
  approverUserIds: string[];
  approverMode: "ANY" | "ALL";
};

/**
 * Resolves the approval chain for a requisition by checking the org's
 * configurable ApprovalRules in priority order.
 *
 * Rules are evaluated in ascending priority order; the first rule whose
 * conditions ALL match is used. If no rule matches, we fall back to the
 * hardcoded defaults so the system never silently swallows a requisition.
 *
 * HARDCODED FALLBACK (shown when no rules exist yet):
 *   < $5,000   → Manager
 *   $5k–$25k   → Manager + Director
 *   ≥ $25,000  → Procurement + Finance
 */
export async function resolveApprovalSteps(
  organizationId: string,
  amount: number,
  category?: string | null,
  department?: string | null,
  /** Everything else a rule can look at. Without it, only rules about the amount, category and department can fit. */
  about?: Facts
): Promise<ApprovalStepDef[]> {
  const facts: Facts = about ?? { ...noFacts(), category: category ? [category] : [], department: department ? [department] : [] };
  const rules = await prisma.approvalRule.findMany({
    where: { organizationId, active: true, kind: "APPROVAL", module: { in: RULE_MODULES } },
    include: { steps: { orderBy: [{ sequence: "asc" }, { stepLabel: "asc" }] } },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  });

  for (const rule of rules) {
    // Nobody is ever approved by a rule that forgot to say who approves.
    if (rule.steps.length === 0) continue;
    if (applies(rule, amount, facts)) {
      // Someone named in the rule may have left since. The rest of the step still applies; if nobody named is left, it goes
      // to whoever handles that kind of step.
      const people = await peopleIn(organizationId, { users: rule.steps.flatMap(s => [...s.approverUserIds, ...(s.assignedUserId ? [s.assignedUserId] : [])]), groups: rule.steps.flatMap(s => s.approverGroupIds) });
      const here = (id: string) => people.of({ users: [id], groups: [] }).length > 0;
      return arrange(rule.steps.map(s => ({
        stepType: s.stepType,
        // A group's name says more than "Approval", when the step has no name of its own.
        stepLabel: s.stepLabel ?? (s.stepType === "CUSTOM" && s.approverGroupIds.length === 1 && s.approverUserIds.length === 0 ? people.groupName(s.approverGroupIds[0]) : null),
        sequence: s.sequence,
        assignedUserId: s.assignedUserId && here(s.assignedUserId) ? s.assignedUserId : null,
        approverUserIds: people.of({ users: s.approverUserIds, groups: s.approverGroupIds }),
        approverMode: (s.approverMode === "ALL" ? "ALL" : "ANY") as "ANY" | "ALL",
      })));
    }
  }

  // ── Hardcoded fallback (used when no rules are configured) ──────────────
  return getHardcodedSteps(amount);
}

function getHardcodedSteps(amount: number): ApprovalStepDef[] {
  if (amount < 5000) {
    return [{ stepType: ApprovalStepType.MANAGER, stepLabel: null, sequence: 1, assignedUserId: null, approverUserIds: [], approverMode: "ANY" }];
  }
  if (amount < 25000) {
    return [
      { stepType: ApprovalStepType.MANAGER, stepLabel: null, sequence: 1, assignedUserId: null, approverUserIds: [], approverMode: "ANY" },
      { stepType: ApprovalStepType.DIRECTOR, stepLabel: null, sequence: 2, assignedUserId: null, approverUserIds: [], approverMode: "ANY" },
    ];
  }
  return [
    { stepType: ApprovalStepType.PROCUREMENT, stepLabel: null, sequence: 1, assignedUserId: null, approverUserIds: [], approverMode: "ANY" },
    { stepType: ApprovalStepType.FINANCE, stepLabel: null, sequence: 2, assignedUserId: null, approverUserIds: [], approverMode: "ANY" },
  ];
}

/** Who decides a step nobody is named on. */
export const ROLE_FOR_STEP: Record<ApprovalStepType, string | null> = {
  MANAGER: null,
  DIRECTOR: "PROCUREMENT",
  PROCUREMENT: "PROCUREMENT",
  FINANCE: "ADMIN",
  CUSTOM: "ADMIN",
};

/** Single source of truth for "can this user act on this pending step?" Nobody decides their own request, Admins included. */
export function canActOnStep(
  step: { stepType: ApprovalStepType; approverId: string | null },
  user: { id: string; role: string },
  requestorId: string
): boolean {
  if (user.id === requestorId) return false;
  // Other Admins can act on any step
  if (user.role === "ADMIN") return true;

  // Assigned approver can always act
  if (step.approverId && step.approverId === user.id) return true;

  // For unassigned manager steps, anyone with APPROVER, PROCUREMENT or ADMIN role can act
  if (step.stepType === ApprovalStepType.MANAGER && !step.approverId) {
    return user.role === "APPROVER" || user.role === "PROCUREMENT";
  }

  // For other step types, check the required role
  const requiredRole = ROLE_FOR_STEP[step.stepType];
  if (!requiredRole) return false;
  return user.role === requiredRole;
}

/** The manager a request should go to: nobody, if they have since been switched off. */
export async function currentManager(managerId: string | null): Promise<string | null> {
  return managerId ? (await prisma.user.findFirst({ where: { id: managerId, ...NOT_DEACTIVATED }, select: { id: true } }))?.id ?? null : null;
}

/**
 * The approvals to save for a request. A step with named approvers becomes one row for each of them sharing a sequence
 * number; approverMode says whether any one of them is enough. Steps that share a position keep sharing it. A manager step goes to the requester's own manager. Whoever
 * made the request is left out: if nobody else is named, the step goes to whoever handles that kind of step.
 */
export function approvalRows(steps: ApprovalStepDef[], managerId: string | null, requestorId: string) {
  const other = (id: string | null) => (id === requestorId ? null : id);
  const at = [...new Set(steps.map(s => s.sequence))].sort((a, b) => a - b);
  return steps.flatMap(s => {
    const row = { stepType: s.stepType, stepLabel: s.stepLabel, sequence: at.indexOf(s.sequence) + 1, approverMode: s.approverMode };
    const named = s.approverUserIds.filter(id => id !== requestorId);
    if (named.length > 0) return named.map(approverId => ({ ...row, approverId }));
    return [{ ...row, approverId: s.stepType === ApprovalStepType.MANAGER ? other(s.assignedUserId) ?? other(managerId) : other(s.assignedUserId) }];
  });
}

type OpenStep = { stepType: ApprovalStepType; approverId: string | null; stepLabel?: string | null; sequence?: number };
type Other = { id: string; role: string };
/** Everyone but the requester who can sign in today. */
const othersHere = (organizationId: string, requestorId: string): Promise<Other[]> =>
  prisma.user.findMany({ where: { organizationId, id: { not: requestorId }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { id: true, role: true } });

/** Whether some step has nobody but the requester who could decide it. */
export async function nobodyCanApprove(organizationId: string, requestorId: string, steps: OpenStep[]): Promise<boolean> {
  if (steps.length === 0) return false;
  const others = await othersHere(organizationId, requestorId);
  return steps.some(s => !others.some(u => canActOnStep(s, u, requestorId)));
}

/** Pure. The steps of the current stage that nobody else can decide. Where any one approver is enough, one other person who can is enough too. */
export function leftToRequester<S extends OpenStep & { approverMode: string }>(stage: S[], others: Other[], requestorId: string): S[] {
  return branchesOf(stage).flatMap(review => {
    const alone = review.filter(s => !others.some(u => canActOnStep(s, u, requestorId)));
    return review[0].approverMode === "ALL" || alone.length === review.length ? alone : [];
  });
}

/**
 * The one exception to "nobody decides their own request": an Admin, while nobody else here could. Otherwise a workspace of
 * one could never buy anything. Worked out afresh each time, so it ends the moment someone else can decide.
 */
export async function soleAdminSteps<S extends OpenStep & { approverMode: string }>(organizationId: string, user: { id: string; role: string }, requestorId: string, stage: S[]): Promise<S[]> {
  if (user.id !== requestorId || user.role !== "ADMIN" || stage.length === 0) return [];
  return leftToRequester(stage, await othersHere(organizationId, requestorId), requestorId);
}
export const NOBODY_ELSE = "You can't approve your own request, and nobody else here can approve it yet. It waits until an Admin can.";
export const SOLE_ADMIN = "Nobody else here can approve every step of this, so you can approve it yourself. That's recorded as self-approved.";
