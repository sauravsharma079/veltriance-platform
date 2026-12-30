import { prisma } from "@/lib/prisma";
import { canActOnStep, soleAdminSteps } from "@/lib/approval-matrix";
import { activeDelegators } from "@/lib/approval-delegation";

/**
 * Approvals that are genuinely this person's turn: the current stage only (not later ones), and either
 * addressed to them, addressed to someone out of office who named them, or open to anyone in their role.
 * An Admin can still act on a step addressed to somebody else, but it isn't listed as theirs to do.
 */
export async function approvalQueue(user: { id: string; role: string; organizationId: string }) {
  const [covering, steps] = await Promise.all([
    activeDelegators(user.id),
    prisma.approvalStep.findMany({
      where: { status: "PENDING", requisition: { organizationId: user.organizationId, status: { notIn: ["DRAFT", "REJECTED", "CANCELLED"] } } },
      include: { requisition: { include: { requestor: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const current = new Map<string, number>();
  for (const s of steps) current.set(s.requisitionId, Math.min(current.get(s.requisitionId) ?? Infinity, s.sequence));
  const now = steps.filter(s => s.sequence === current.get(s.requisitionId)), seen = new Set<string>(), alone = new Set<string>();
  // Their own only when they're the sole Admin and nobody else could decide it.
  for (const id of new Set(now.filter(s => s.requisition.requestorId === user.id).map(s => s.requisitionId))) for (const s of await soleAdminSteps(user.organizationId, user, user.id, now.filter(x => x.requisitionId === id))) alone.add(s.id);
  return now.filter(s => {
    if (seen.has(s.requisitionId)) return false;
    const mine = s.requisition.requestorId === user.id ? alone.has(s.id) : s.approverId ? s.approverId === user.id || covering.includes(s.approverId) : canActOnStep(s, user, s.requisition.requestorId);
    if (mine) seen.add(s.requisitionId);
    return mine;
  });
}
