import { prisma } from "@/lib/prisma";

// Who an open approval is really with. A team name is no use when nobody in that team has ever signed in, so it says who can
// decide it today, and why it's them. It has to agree with groupRecipients in lib/approval-notify.ts, which asks them.

export type Here = { id: string; name: string; role: string };
/** Everyone who can sign in today. */
export const peopleHere = (organizationId: string): Promise<Here[]> =>
  prisma.user.findMany({ where: { organizationId, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });

type Step = { stepType: string; approverId?: string | null; approver?: { name: string } | null };
export type Asked = { who: string; /** Why it's them, when that isn't obvious. */ note?: string };
const TEAM: Record<string, string> = { MANAGER: "any approver", DIRECTOR: "the Procurement team", PROCUREMENT: "the Procurement team", FINANCE: "an admin", CUSTOM: "an admin" };
const said = (us: Here[], team: string) => (us.length === 0 ? null : us.length <= 2 ? us.map(u => u.name).join(" or ") : team);

/** Pure. Who can decide this step. `name` is the named approver's, for steps that have one. */
export function askedFor(step: Step, here: Here[], requester: { id: string; name: string }, name?: string): Asked {
  const others = here.filter(u => u.id !== requester.id), having = (...roles: string[]) => others.filter(u => roles.includes(u.role)), admins = said(having("ADMIN"), "an admin");
  const nobody = (why: string): Asked => ({ who: "an admin", note: `${why}, and there's no other Admin who can decide it yet. Someone has to be invited in Settings, under People.` });
  const named = step.approver?.name ?? name;
  if (step.approverId) {
    if (!named) return { who: "an approver" };
    if (others.some(u => u.id === step.approverId)) return { who: named };
    return admins ? { who: admins, note: `${named} can't sign in yet, so ${admins === "an admin" ? "an Admin decides" : `${admins} can decide`} for them.` } : nobody(`${named} can't sign in yet`);
  }
  if (step.stepType === "MANAGER") {
    const why = `${requester.name} has no manager set`, approvers = said(having("APPROVER"), TEAM.MANAGER);
    if (approvers) return { who: approvers, note: `${why}, so ${approvers === TEAM.MANAGER ? "any approver can decide" : `it's with ${approvers}`}.` };
    const buyers = said(having("PROCUREMENT", "ADMIN"), "Procurement or an admin");
    return buyers ? { who: buyers, note: `${why} and there are no approvers, so it's with ${buyers}.` } : nobody(`${why} and there are no approvers`);
  }
  if (step.stepType === "DIRECTOR" || step.stepType === "PROCUREMENT") {
    const buyers = said(having("PROCUREMENT"), TEAM.PROCUREMENT);
    if (buyers) return { who: buyers };
    return admins ? { who: admins, note: `Nobody in Procurement has signed in yet, so it's with ${admins}.` } : nobody("Nobody in Procurement has signed in yet");
  }
  return admins ? { who: admins } : nobody("It needs an Admin");
}
/** The steps of a request, each saying who it's with while it's open. */
export const withAsked = <S extends Step & { status: string }>(steps: S[], here: Here[], requester: { id: string; name: string }): (S & { asked?: Asked })[] => steps.map(s => (s.status === "PENDING" ? { ...s, asked: askedFor(s, here, requester) } : s));
