import type { Prisma, RiskAssessment } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { newSigningToken, publicBaseUrl, sha256 } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { day } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { recomputeAndSaveSupplierRisk, reviewOf } from "@/lib/supplier-risk";
import { exposureOf, reviewMonths, type Level, type Profile } from "@/lib/tprm/exposure";
import { CHECKS, questionsFor, type CheckId } from "@/lib/tprm/questions";
import { carryOver, gapsOf, unanswered, type Answers, type Checks, type Decision } from "@/lib/tprm/score";

// One round of due diligence, from what a supplier does for us to what we decided. Every step checks where it stands first.

export const OPEN = ["DRAFT", "SENT", "SUBMITTED"];
const DAY = 864e5, REMIND_EVERY = 5, REMINDERS = 3;
type Actor = { id: string; name: string };
type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const no = (status: number, error: string) => ({ ok: false as const, status, error });
const moved = no(409, "Someone else just changed this. Refresh to see where it stands now");
const told = (a: { organizationId: string; supplierId: string }, name: string, who: Partial<Actor>, details: Record<string, unknown>) => logAudit({ organizationId: a.organizationId, userId: who.id, userName: who.name, action: "UPDATED", entity: "SUPPLIER", entityId: a.supplierId, entityLabel: name, details: { assessment: true, ...details } });

/** People at the workspace to tell: whoever started it, or looks after the supplier, otherwise Procurement. */
async function team(a: { organizationId: string; createdById: string | null }, assignedUserId: string | null) {
  const real = { AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, buyers = { organizationId: a.organizationId, role: { in: ["PROCUREMENT" as const, "ADMIN" as const] }, ...real };
  const ids = [a.createdById, assignedUserId].filter((x): x is string => !!x), mine = ids.length ? await prisma.user.findMany({ where: { ...buyers, id: { in: ids } }, select: { name: true, email: true } }) : [];
  return mine.length ? mine : prisma.user.findMany({ where: buyers, select: { name: true, email: true }, take: 5 });
}

/** Saves what the supplier does for us, starting an assessment if none is open. Only one is ever open for a supplier. */
export async function saveProfile(supplier: { id: string; organizationId: string; name: string }, profile: Profile, actor: Actor): Promise<Result<{ id: string; exposure: Level }>> {
  const e = exposureOf(profile), r = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${supplier.id} FOR UPDATE`;
    const open = await tx.riskAssessment.findFirst({ where: { supplierId: supplier.id, status: { in: OPEN } } });
    if (open && open.status !== "DRAFT") return null;
    const last = open ?? await tx.riskAssessment.findFirst({ where: { supplierId: supplier.id, status: "DECIDED" }, orderBy: { decidedAt: "desc" } });
    const data = { profile: profile as unknown as Prisma.InputJsonObject, exposure: e.level, exposureScore: e.score, answers: carryOver(profile, e.level, (last?.answers ?? {}) as Answers) as Prisma.InputJsonObject };
    const a = open ? await tx.riskAssessment.update({ where: { id: open.id }, data }) : await tx.riskAssessment.create({ data: { ...data, organizationId: supplier.organizationId, supplierId: supplier.id, createdById: actor.id, createdByName: actor.name } });
    await tx.supplier.update({ where: { id: supplier.id }, data: { exposure: e.level, ...(profile.replace === "none" && (profile.impact === "days" || profile.impact === "hours") && { businessCritical: true }) } });
    return a.id;
  });
  if (!r) return no(409, "This is already with the supplier. Take it back first if you need to change it");
  await told({ organizationId: supplier.organizationId, supplierId: supplier.id }, supplier.name, actor, { exposure: e.level });
  return { ok: true, id: r, exposure: e.level };
}

type Full = RiskAssessment & { supplier: { id: string; name: string; contactName: string | null; contactEmail: string | null; assignedUserId: string | null; riskReviewDue: Date | null }; organization: { id: string; name: string } };
export const WITH = { supplier: { select: { id: true, name: true, contactName: true, contactEmail: true, assignedUserId: true, riskReviewDue: true } }, organization: { select: { id: true, name: true } } };

/** Sends the questions, or sends them again. Each send makes a new link and ends the last. If the email fails, nothing changes. */
export async function send(a: Full, opts: { origin?: string; days?: number; by: Partial<Actor>; reminder?: boolean; note?: string }): Promise<Result<{ email: string }>> {
  const from = opts.note ? ["SUBMITTED"] : ["DRAFT", "SENT"], to = a.supplier.contactEmail;
  if (!from.includes(a.status)) return moved;
  if (!to) return no(422, `${a.supplier.name} has no contact email. Add one on their page first`);
  const wrong = await supplierSideProblem(a.organizationId, [to]);
  if (wrong) return no(422, wrong);
  const { token, tokenHash } = newSigningToken(), now = new Date(), first = a.status === "DRAFT", dueDate = first || opts.note || !a.dueDate ? new Date(now.getTime() + (opts.days ?? 14) * DAY) : a.dueDate;
  const claimed = await prisma.riskAssessment.updateMany({ where: { id: a.id, status: a.status, tokenHash: a.tokenHash }, data: { status: "SENT", tokenHash, sentTo: to, sentAt: a.sentAt ?? now, dueDate, submittedAt: null, answeredById: null, answeredByName: null, note: opts.note ?? a.note, ...(first || opts.note ? { reminders: 0, lastReminderAt: null } : { reminders: { increment: 1 }, lastReminderAt: now }) } });
  if (claimed.count === 0) return moved;
  const count = questionsFor(a.profile as Profile, a.exposure as Level).length, why = opts.note ? `${a.organization.name} has looked at your answers and would like you to go over some of them again:\n\n${opts.note}` : first ? `${a.organization.name} asks the companies it works with a few questions about how they handle security, people and continuity. There are ${count} short questions for ${a.supplier.name}, mostly yes or no.` : `A reminder: ${a.organization.name} is waiting for ${a.supplier.name}'s answers to ${count} short questions.`;
  const sent = await sendEmail({ to, subject: `${first ? "" : opts.note ? "Please look again: " : "Reminder: "}Questions from ${a.organization.name}`, text: `Hello ${a.supplier.contactName ?? a.supplier.name},\n\n${why}\n\nPlease answer by ${day(dueDate)}. No account is needed, and you can stop and come back:\n${publicBaseUrl(opts.origin)}/assess/${token}\n\nUse the newest link we've sent. If a colleague knows the answers better, you can pass this on to them.\n\n${a.organization.name}` });
  if (sent.sent === false) {
    await prisma.riskAssessment.updateMany({ where: { id: a.id, tokenHash }, data: { status: a.status, tokenHash: a.tokenHash, sentTo: a.sentTo, sentAt: a.sentAt, dueDate: a.dueDate, submittedAt: a.submittedAt, answeredById: a.answeredById, answeredByName: a.answeredByName, note: a.note, reminders: a.reminders, lastReminderAt: a.lastReminderAt } });
    return no(502, `The email to ${to} didn't go out: ${sent.reason}. Nothing was changed`);
  }
  await told(a, a.supplier.name, opts.by, { sent: first ? "questions" : opts.note ? "back" : "reminder" });
  return { ok: true, email: to };
}

/** Adds answers to those already there. `by` is the colleague answering for them, or null when it's the supplier. */
export async function saveAnswers(id: string, answers: Answers, by: Actor | null): Promise<Result> {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "RiskAssessment" WHERE id = ${id} FOR UPDATE`;
    const a = await tx.riskAssessment.findUnique({ where: { id } });
    if (!a || a.status !== (by ? "DRAFT" : "SENT")) return no(409, by ? "This isn't a draft any more, so the answers can't be changed here" : "These answers have already been sent");
    const asked = new Set(questionsFor(a.profile as Profile, a.exposure as Level).map(q => q.id)), fit = Object.fromEntries(Object.entries(answers).filter(([k]) => asked.has(k)));
    await tx.riskAssessment.update({ where: { id }, data: { answers: { ...(a.answers as Answers), ...fit } as Prisma.InputJsonObject } });
    return { ok: true as const };
  });
}

export async function submit(a: Full, by: Actor | null, origin?: string): Promise<Result> {
  const left = unanswered(a.profile as Profile, a.exposure as Level, a.answers as Answers).length;
  if (left) return no(422, `${left} question${left === 1 ? " still needs" : "s still need"} an answer`);
  const done = await prisma.riskAssessment.updateMany({ where: { id: a.id, status: by ? "DRAFT" : "SENT", updatedAt: a.updatedAt }, data: { status: "SUBMITTED", submittedAt: new Date(), answeredById: by?.id ?? null, answeredByName: by?.name ?? null, note: null } });
  if (done.count === 0) return moved;
  await told(a, a.supplier.name, by ?? { name: `${a.supplier.name} (supplier)` }, { answered: true });
  if (!by) {
    const gaps = gapsOf(reviewOf(a)), n = gaps.length;
    await Promise.all((await team(a, a.supplier.assignedUserId)).map(u => sendEmail({ to: u.email, subject: `${a.supplier.name} has answered your risk questions`, text: `Hello ${u.name},\n\n${a.supplier.name} has answered every question. ${n === 0 ? "Nothing falls short of what you look for." : `${n} answer${n === 1 ? " falls" : "s fall"} short of what you look for.`}\n\nReview and decide here:\n${publicBaseUrl(origin)}/dashboard/risk/${a.supplierId}?tab=assessment\n\n${a.organization.name}` }).catch(() => {})));
  }
  return { ok: true };
}

export async function saveCheck(a: Full, id: CheckId, result: "CLEAR" | "CONCERN" | null, note: string, by: Actor): Promise<Result> {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "RiskAssessment" WHERE id = ${a.id} FOR UPDATE`;
    const now = await tx.riskAssessment.findUniqueOrThrow({ where: { id: a.id } });
    if (!OPEN.includes(now.status)) return no(409, "This assessment is finished, so it can't be changed");
    const { [id]: _was, ...rest } = now.checks as Checks;
    await tx.riskAssessment.update({ where: { id: a.id }, data: { checks: { ...rest, ...(result && { [id]: { result, ...(note && { note }), by: by.name, at: new Date().toISOString() } }) } as Prisma.InputJsonObject } });
    return { ok: true as const };
  });
}

/** Whoever answered for a supplier who could do real harm can't also be the one who accepts the answers. Pure. */
export const ownAnswers = (a: { answeredById: string | null; exposure: string }, actorId: string) => a.answeredById === actorId && (a.exposure === "HIGH" || a.exposure === "CRITICAL");
/** A supplier who could hardly hurt us can be decided on without asking them anything. Pure. */
export const canDecide = (a: { status: string; exposure: string }) => a.status === "SUBMITTED" || (a.status === "DRAFT" && a.exposure === "LOW");

export type ToFix = { questionId: string; severity: Level; dueDate: string; ownerId?: string | null };
export async function decide(a: Full, d: { decision: Decision; note: string; fix: ToFix[]; tell: boolean }, by: Actor): Promise<Result<{ problems: number; emailed: boolean; emailNote?: string }>> {
  if (!canDecide(a)) return moved;
  if (ownAnswers(a, by.id)) return no(403, "You filled in these answers, so someone else in Procurement or an Admin has to decide");
  if (d.decision !== "ACCEPTED" && d.note.trim().length < 3) return no(422, d.decision === "DECLINED" ? "Please say why" : "Please say what they have to do");
  const gaps = new Map(gapsOf(reviewOf(a)).map(g => [g.questionId, g])), fix = d.fix.filter(f => gaps.has(f.questionId)), now = new Date();
  const reviewDue = d.decision === "DECLINED" ? null : new Date(now);
  reviewDue?.setMonth(reviewDue.getMonth() + reviewMonths(a.exposure as Level, d.decision === "CONDITIONS"));
  const done = await prisma.$transaction(async tx => {
    const claimed = await tx.riskAssessment.updateMany({ where: { id: a.id, status: a.status, updatedAt: a.updatedAt }, data: { status: "DECIDED", decision: d.decision, decisionNote: d.note.trim() || null, decidedById: by.id, decidedByName: by.name, decidedAt: now, tokenHash: null } });
    if (claimed.count === 0) return false;
    for (const f of fix) {
      const g = gaps.get(f.questionId)!, data = { assessmentId: a.id, severity: f.severity, dueDate: new Date(f.dueDate), ...(f.ownerId !== undefined && { ownerId: f.ownerId }) };
      // Asked for last time and still not right: the same problem goes on, rather than a second one starting.
      const same = await tx.riskFinding.findFirst({ where: { supplierId: a.supplierId, questionId: f.questionId, status: { not: "CLOSED" } } });
      if (same) await tx.riskFinding.update({ where: { id: same.id }, data: { ...data, escalatedAt: null } });
      else await tx.riskFinding.create({ data: { ...data, organizationId: a.organizationId, supplierId: a.supplierId, domain: g.area, description: g.text, questionId: f.questionId, createdById: by.id } });
    }
    await tx.supplier.update({ where: { id: a.supplierId }, data: { exposure: a.exposure, riskReviewDue: reviewDue } });
    return true;
  });
  if (!done) return moved;
  await recomputeAndSaveSupplierRisk(a.supplierId);
  await told(a, a.supplier.name, by, { decision: d.decision, problems: fix.length });
  const to = a.sentTo ?? a.supplier.contactEmail;
  if (!d.tell || !fix.length || !to) return { ok: true, problems: fix.length, emailed: false };
  const sent = await sendEmail({ to, subject: `What ${a.organization.name} needs you to put right`, text: `Hello ${a.supplier.contactName ?? a.supplier.name},\n\nThank you for answering ${a.organization.name}'s questions. ${fix.length === 1 ? "One thing needs" : `${fix.length} things need`} putting right:\n\n${fix.map(f => `  • ${gaps.get(f.questionId)!.text}. By ${day(new Date(f.dueDate))}`).join("\n")}\n\nReply to your contact there when each is done, with something that shows it.\n\n${a.organization.name}` });
  return { ok: true, problems: fix.length, emailed: sent.sent, ...(sent.sent === false && { emailNote: sent.reason }) };
}

/** Takes it back from the supplier to change it. The link they have stops working; their answers so far are kept. */
export async function recall(a: Full, by: Actor): Promise<Result> {
  const done = await prisma.riskAssessment.updateMany({ where: { id: a.id, OR: [{ status: "SENT" }, { status: "SUBMITTED" }] }, data: { status: "DRAFT", tokenHash: null, sentAt: null, dueDate: null, submittedAt: null, answeredById: null, answeredByName: null, reminders: 0, lastReminderAt: null } });
  if (done.count === 0) return moved;
  await told(a, a.supplier.name, by, { recalled: true });
  return { ok: true };
}
export async function cancel(a: Full, by: Actor): Promise<Result> {
  const done = await prisma.riskAssessment.updateMany({ where: { id: a.id, status: { in: OPEN } }, data: { status: "CANCELLED", tokenHash: null } });
  if (done.count === 0) return moved;
  // A review that was due would otherwise open again tomorrow.
  if (a.supplier.riskReviewDue && a.supplier.riskReviewDue <= new Date()) await prisma.supplier.update({ where: { id: a.supplierId }, data: { riskReviewDue: new Date(Date.now() + 30 * DAY) } });
  await told(a, a.supplier.name, by, { cancelled: true });
  return { ok: true };
}

export async function byToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const a = await prisma.riskAssessment.findUnique({ where: { tokenHash: sha256(token) }, include: { ...WITH, organization: { select: { id: true, name: true, licensedModules: true, licenseExpiresAt: true } } } });
  return a && OPEN.includes(a.status) && hasModule(a.organization, "TPRM") ? a : null;
}

/** Every day: remind suppliers who haven't answered, and open a review for anyone whose next one is due. A person sends it. */
export async function runTprm(now = new Date(), organizationId?: string) {
  const out = { reminded: 0, opened: 0 }, licensed = { licensedModules: { hasEvery: ["TPRM" as const, "SUPPLIER_RISK" as const] }, OR: [{ licenseExpiresAt: null }, { licenseExpiresAt: { gt: now } }] }, where = { ...(organizationId && { organizationId }), organization: licensed };
  const quiet = new Date(now.getTime() - REMIND_EVERY * DAY + 36e5);
  const waiting = await prisma.riskAssessment.findMany({ where: { ...where, status: "SENT", reminders: { lt: REMINDERS }, sentAt: { lte: quiet }, OR: [{ lastReminderAt: null }, { lastReminderAt: { lte: quiet } }] }, include: WITH, take: 200 });
  for (const a of waiting) if ((await send(a, { by: { name: "Ocriwa" }, reminder: true }).catch(() => null))?.ok) out.reminded++;

  const due = await prisma.supplier.findMany({ where: { ...where, status: "ACTIVE", riskReviewDue: { lte: now }, riskAssessments: { none: { status: { in: OPEN } } } }, select: { id: true, name: true, organizationId: true, assignedUserId: true, organization: { select: { name: true } } }, take: 200 });
  for (const s of due) {
    const made = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${s.id} FOR UPDATE`;
      if (await tx.riskAssessment.count({ where: { supplierId: s.id, status: { in: OPEN } } })) return null;
      const last = await tx.riskAssessment.findFirst({ where: { supplierId: s.id, status: "DECIDED" }, orderBy: { decidedAt: "desc" } });
      return last && { last, now: await tx.riskAssessment.create({ data: { organizationId: s.organizationId, supplierId: s.id, profile: last.profile as Prisma.InputJsonObject, exposure: last.exposure, exposureScore: last.exposureScore, answers: last.answers as Prisma.InputJsonObject } }) };
    }).catch(e => { console.error("[tprm] review failed:", s.id, e); return null; });
    if (!made) continue;
    out.opened++;
    await Promise.all((await team({ organizationId: s.organizationId, createdById: made.last.createdById }, s.assignedUserId)).map(u => sendEmail({ to: u.email, subject: `Time to review ${s.name}`, text: `Hello ${u.name},\n\n${s.name}'s risk was last decided on ${day(made.last.decidedAt ?? made.last.createdAt)}, and it's time to look again. A new assessment is ready, with last time's answers filled in.\n\nCheck what they do for you, then send it:\n${publicBaseUrl()}/dashboard/risk/${s.id}?tab=assessment\n\n${s.organization.name}` }).catch(() => {})));
  }
  return out;
}
export { CHECKS };
