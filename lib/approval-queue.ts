import { prisma } from "@/lib/prisma";
import { canActOnStep } from "@/lib/approval-matrix";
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
  const seen = new Set<string>();
  return steps.filter(s => {
    if (s.sequence !== current.get(s.requisitionId) || seen.has(s.requisitionId)) return false;
    const mine = s.approverId ? s.approverId === user.id || covering.includes(s.approverId) : canActOnStep(s, user);
    if (mine) seen.add(s.requisitionId);
    return mine;
  });
}
