import { Prisma } from "@prisma/client";
import { groupRecipients } from "@/lib/approval-notify";
import { logAudit } from "@/lib/audit";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { FIND_SUPPLIER, isPrivateKey } from "@/lib/intake/answers";
import { isDirect } from "@/lib/order-approval";
import { FLAGGED, type Flagged } from "@/lib/part-quotes";
import { prisma } from "@/lib/prisma";
import { settingUp } from "@/lib/before-approval";
import { closeQuotes } from "@/lib/request-quotes";
import { currentStage } from "@/lib/requisition-access";
import { IN_APPROVAL } from "@/lib/requisition-status";

// Until it's decided, a request still belongs to whoever asked. They can take it back, correct it and send it again, or drop it.

type Who = { id: string; name: string; role: string };
type Asked = { status: string; requestorId: string; customFieldAnswers?: unknown };
const theirs = (r: Asked, me: Pick<Who, "id" | "role">) => r.requestorId === me.id || me.role === "ADMIN";
/** An order written by hand has a request behind it that stands or falls with the order, so that one is changed on the order. */
export const canTakeBack = (r: Asked, me: Pick<Who, "id" | "role">): boolean => (IN_APPROVAL as readonly string[]).includes(r.status) && !isDirect(r.customFieldAnswers) && theirs(r, me);
export const canDrop = (r: Asked, me: Pick<Who, "id" | "role">): boolean => r.status === "DRAFT" && theirs(r, me);

/** What was kept beside the answers was worked out for the last time it was sent, and is worked out again next time. */
export function asDraft(r: { customFieldAnswers?: unknown; policyException: boolean; policyExceptionNote: string | null; lineItems: { supplierId: string | null }[] }) {
  const all = (r.customFieldAnswers ?? {}) as Record<string, unknown>, flagged = all[FLAGGED] as Flagged | undefined;
  return {
    // Nobody is chosen for some of it, and Procurement had been asked to find someone. That's still what's wanted.
    customFieldAnswers: { ...Object.fromEntries(Object.entries(all).filter(([k]) => !isPrivateKey(k))), ...(r.lineItems.some(l => !l.supplierId) && { [FIND_SUPPLIER]: true }) } as Prisma.InputJsonObject,
    // Only what a policy or budget added comes off. What they said themselves stays.
    ...(flagged && { policyException: flagged.own, policyExceptionNote: flagged.said }),
  };
}

/** Makes it a draft again, as long as it still is where `where` says, so it can't cross with someone deciding it. */
export async function putBack(tx: Prisma.TransactionClient, r: Parameters<typeof asDraft>[0] & { id: string }, where: Prisma.RequisitionWhereInput): Promise<boolean> {
  const claimed = await tx.requisition.updateMany({ where: { ...where, id: r.id, purchaseOrders: { none: {} } }, data: { status: "DRAFT", submittedAt: null, requireSourcing: false, requireContract: false, sourcingEventId: null, ...asDraft(r) } });
  if (claimed.count === 0) return false;
  await tx.approvalStep.deleteMany({ where: { requisitionId: r.id } });
  await tx.requisitionWatcher.deleteMany({ where: { requisitionId: r.id } });
  return true;
}

export type Outcome = { ok: true } | { ok: false; status: number; error: string };
const GONE = "This can't be taken back any more. Reload the page to see where the request stands";

export async function takeBack(o: { requisitionId: string; organizationId: string; actor: Who; origin?: string }): Promise<Outcome> {
  const r = await prisma.requisition.findFirst({
    where: { id: o.requisitionId, organizationId: o.organizationId },
    select: { id: true, requisitionNumber: true, title: true, status: true, organizationId: true, requestorId: true, sourcingEventId: true, organization: { select: { name: true } }, customFieldAnswers: true, policyException: true, policyExceptionNote: true, lineItems: { select: { supplierId: true } }, approvalSteps: { orderBy: { sequence: "asc" }, include: { approver: { select: { name: true } } } }, requestor: { select: { id: true, name: true, email: true, managerId: true } } },
  });
  if (!r || !theirs(r, o.actor)) return { ok: false, status: 404, error: "Not found" };
  if (!canTakeBack(r, o.actor)) return { ok: false, status: 409, error: isDirect(r.customFieldAnswers) ? "This was written as an order, so change or cancel it on the order" : GONE };
  const waiting = currentStage(r.approvalSteps), told = await groupRecipients(r, waiting).catch(() => []);
  // Only while it's still being approved, so it can't cross with the last approval and leave an order behind.
  const done = await prisma.$transaction(tx => putBack(tx, r, { status: { in: [...IN_APPROVAL] } }));
  if (!done) return { ok: false, status: 409, error: GONE };
  // Suppliers stop quoting. Once a quote has been taken up, its price and supplier are on the request and stay there.
  await closeQuotes({ organizationId: o.organizationId, eventId: r.sourcingEventId, orgName: r.organization.name, by: o.actor, stillWanted: !settingUp(r) });
  const approved = [...new Set(r.approvalSteps.filter(s => s.status === "APPROVED").flatMap(s => (s.approver ? [s.approver.name] : [])))];
  await logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "UPDATED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: { takenBack: true, ...(approved.length && { approvedBefore: approved }) } });
  // Whoever was being waited for needn't look at it any more. If someone else took it back, whoever asked hears about it.
  const own = r.requestorId === o.actor.id, link = `${publicBaseUrl(o.origin)}/requisitions/${r.id}`;
  await Promise.all([
    ...told.filter(p => p.id !== o.actor.id).map(p => sendEmail({ to: p.email, subject: `No decision needed: ${r.title}`, text: `Hello ${p.name},\n\n${o.actor.name} took back ${r.requisitionNumber} (${r.title}) before it was decided, so there's nothing for you to do. If it's submitted again, you'll be asked then.` })),
    ...(own ? [] : [sendEmail({ to: r.requestor.email, subject: `Back with you: ${r.title}`, text: `Hello ${r.requestor.name},\n\n${o.actor.name} took ${r.requisitionNumber} (${r.title}) out of approval. It's a draft again, with everything you entered still there. You can change it, submit it again, or cancel it.\n\n${link}` })]),
  ].map(p => p.catch(() => null)));
  return { ok: true };
}

export async function dropDraft(o: { requisitionId: string; organizationId: string; actor: Who }): Promise<Outcome> {
  const r = await prisma.requisition.findFirst({ where: { id: o.requisitionId, organizationId: o.organizationId }, select: { id: true, requisitionNumber: true, status: true, requestorId: true } });
  if (!r || !theirs(r, o.actor)) return { ok: false, status: 404, error: "Not found" };
  const gone = await prisma.requisition.updateMany({ where: { id: r.id, status: "DRAFT" }, data: { status: "CANCELLED" } });
  if (gone.count === 0) return { ok: false, status: 409, error: "Only a draft can be cancelled. Take the request back first" };
  await logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "CANCELLED", entity: "REQUISITION", entityId: r.id, entityLabel: r.requisitionNumber, details: {} });
  return { ok: true };
}
