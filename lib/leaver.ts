import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { branchKey } from "@/lib/approval-branches";
import { prisma } from "@/lib/prisma";
import { NOT_DEACTIVATED } from "@/lib/user-status";

/**
 * Someone is losing access while requests wait for their approval. Nobody else would be asked, so each one goes to their
 * manager, or to the Admin who switched them off. Never to the person who made the request: then it goes to whoever handles
 * that kind of step.
 */
export async function handOverApprovals(opts: { organizationId: string; leaver: { id: string; managerId: string | null }; admin: { id: string } }): Promise<string[]> {
  const steps = await prisma.approvalStep.findMany({
    where: { approverId: opts.leaver.id, status: "PENDING", requisition: { organizationId: opts.organizationId, status: { notIn: ["DRAFT", "REJECTED", "CANCELLED"] } } },
    select: { id: true, sequence: true, stepType: true, stepLabel: true, requisitionId: true, requisition: { select: { requestorId: true, approvalSteps: { where: { status: "PENDING" }, select: { id: true, sequence: true, stepType: true, stepLabel: true, approverId: true } } } } },
  });
  if (steps.length === 0) return [];
  const manager = opts.leaver.managerId ? await prisma.user.findFirst({ where: { id: opts.leaver.managerId, organizationId: opts.organizationId, AND: [NOT_DEACTIVATED, { authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { id: true } }) : null;
  const tell = new Set<string>();
  for (const s of steps) {
    const beside = s.requisition.approvalSteps.filter(x => x.id !== s.id && branchKey(x) === branchKey(s));
    const to = [manager?.id, opts.admin.id].find(id => id && id !== s.requisition.requestorId) ?? null;
    // They may already be deciding the same step, and one person is only asked once.
    const already = to !== null && beside.some(x => x.approverId === to);
    await prisma.approvalStep.updateMany({ where: { id: s.id, status: "PENDING" }, data: already ? { status: "SKIPPED" } : { approverId: to, remindedAt: null, escalatedAt: null } });
    if (!already && s.sequence === Math.min(...s.requisition.approvalSteps.map(x => x.sequence))) tell.add(s.requisitionId);
  }
  return [...tell];
}

export async function tellNewApprovers(requisitionIds: string[], origin?: string) {
  for (const requisitionId of requisitionIds) await notifyCurrentApprovers({ requisitionId, origin }).catch(e => console.error("[leaver] couldn't tell the new approver:", e instanceof Error ? e.message : e));
}
