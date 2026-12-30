import { ApprovalStepType, RequisitionStatus, type Requisition } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { wake } from "@/lib/agents/events";
import { logAudit } from "@/lib/audit";
import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { routeApproved } from "@/lib/requisition-approval";
import { STATUS_FOR_STEP } from "@/lib/approval-matrix";
import { planRequisition } from "@/lib/orchestrator";

export type SubmitResult = { status: number; json: unknown };

/**
 * Moves a DRAFT requisition into the approval chain (or straight on, if policy approves it outright).
 * Shared by the in-app submit button and the one-click confirmation links sent to email/Slack requesters.
 * The claim on status DRAFT is atomic, so a double click or a replayed link submits it once.
 */
export async function submitDraft(opts: {
  requisition: Requisition; organizationId: string; origin?: string;
  via?: string; // the connected system that submitted it on the requester's behalf
  actor: { id: string; name: string; role: string; managerId: string | null };
}): Promise<SubmitResult> {
  const { requisition, actor, organizationId } = opts;
  const id = requisition.id;
  if (requisition.status !== "DRAFT") return { status: 422, json: { error: "Only draft requisitions can be submitted" } };

  const lines = await prisma.requisitionLineItem.findMany({ where: { requisitionId: id }, select: { supplierId: true } });
  const plan = await planRequisition({
    organizationId, requestorId: requisition.requestorId, amount: Number(requisition.totalAmount), currency: requisition.currency,
    category: requisition.category, department: requisition.department, costCenter: requisition.costCenter, requisitionId: id,
    supplierIds: [...new Set(lines.map(l => l.supplierId).filter((x): x is string => !!x))],
  });
  if (plan.decision.blocked) return { status: 422, json: { error: plan.decision.blocked, code: "BUDGET_BLOCKED" } };
  const approvalSteps = plan.decision.steps;
  const newStatus = approvalSteps.length > 0 ? STATUS_FOR_STEP[approvalSteps[0].stepType] : RequisitionStatus.APPROVED;

  const claimed = await prisma.requisition.updateMany({ where: { id, status: "DRAFT" }, data: { status: newStatus, submittedAt: new Date() } });
  if (claimed.count === 0) return { status: 409, json: { error: "This request was just submitted" } };
  const updated = await prisma.requisition.update({
    where: { id },
    data: {
      requireSourcing: plan.decision.requireSourcing,
      ...(plan.policyException && { policyException: true, policyExceptionNote: [requisition.policyExceptionNote, plan.policyExceptionNote].filter(Boolean).join(" ") }),
      approvalSteps: {
        create: approvalSteps.map((step, i) => ({
          stepType: step.stepType, stepLabel: step.stepLabel, sequence: i + 1,
          approverId: step.stepType === ApprovalStepType.MANAGER ? (step.assignedUserId ?? actor.managerId) : step.assignedUserId,
        })),
      },
    },
    include: { lineItems: true, approvalSteps: true },
  });

  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "SUBMITTED", entity: "REQUISITION", entityId: id, entityLabel: requisition.requisitionNumber, details: { status: updated.status, ...(opts.via && { via: opts.via }) } });

  if (approvalSteps.length > 0) wake(organizationId, "request-reviewer", { requisitionId: id });
  // Tell the approvers straight away — or, if a rule approved it outright, raise the PO now.
  if (approvalSteps.length > 0) await notifyCurrentApprovers({ requisitionId: id, origin: opts.origin }).catch(e => console.error("[submit] approver notification failed:", e));
  else {
    await logAudit({ organizationId, userName: "Policy engine", action: "APPROVED", entity: "REQUISITION", entityId: id, entityLabel: requisition.requisitionNumber, details: { auto: true, reason: plan.decision.notes[0] } });
    await routeApproved({ requisitionId: id, organizationId, actor }).catch(e => console.error("[submit] routing failed:", e));
  }
  return { status: 200, json: { requisition: updated, policy: { autoApproved: plan.decision.autoApproved, requireSourcing: plan.decision.requireSourcing, flags: plan.decision.flags, notes: plan.decision.notes } } };
}
