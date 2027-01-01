import type { Prisma, Supplier } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { tellErp } from "@/lib/erp/keep";
import { rematchInvoicesForSupplier } from "@/lib/invoicing";
import { prisma } from "@/lib/prisma";
import { accountText, approveProblem, bankLines, readBank, sameBank, type Details } from "@/lib/site-bank";
import { askForSecondApproval, otherApprovers } from "@/lib/supplier-approval";

// An account for one of a supplier's sites: entered by one person, approved by another, and never altered in between.

type Actor = { id: string; name: string };
type Db = Prisma.TransactionClient;
const fail = (status: number, error: string) => ({ ok: false as const, status, error });
export class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }
const GONE = "This account was dealt with by someone else just now. Reload the page to see where it stands";
const log = (s: Pick<Supplier, "id" | "organizationId" | "name">, actor: Actor, site: string, siteDone: string, action: "UPDATED" | "APPROVED" | "REJECTED" | "VIEWED" = "UPDATED", more: Record<string, unknown> = {}) => logAudit({ organizationId: s.organizationId, userId: actor.id, userName: actor.name, action, entity: "SUPPLIER", entityId: s.id, entityLabel: s.name, details: { site, siteDone, ...more } });

/** Holds the supplier, so two people can't change where its money goes at once. */
async function holding<T>(supplierId: string, run: (tx: Db, s: Supplier) => Promise<T>) {
  try { return { ok: true as const, value: await prisma.$transaction(async tx => run(tx, await tx.supplier.update({ where: { id: supplierId }, data: { updatedAt: new Date() } })), { timeout: 15_000 }) }; }
  catch (x) { if (x instanceof Refused) return fail(x.status, x.message); throw x; }
}

/** Puts a new account in line for approval, in place of one still waiting. `by` is null when the supplier gave it in the onboarding form. */
export async function enterAccount(tx: Db, s: Pick<Supplier, "id" | "organizationId" | "status">, siteId: string, d: Details, by: Actor | null, how?: string) {
  await tx.siteBankAccount.updateMany({ where: { siteId, status: "WAITING" }, data: { status: "WITHDRAWN", decidedAt: new Date(), reason: "Entered again" } });
  const a = await tx.siteBankAccount.create({ data: { ...d, organizationId: s.organizationId, supplierId: s.id, siteId, how: how ?? null, enteredById: by?.id ?? null, enteredByName: by?.name ?? null } });
  // While the supplier itself is being approved, whoever approves them approves this too, so it counts as a change to their bank details.
  if (s.status === "PENDING_APPROVAL") await tx.supplier.update({ where: { id: s.id }, data: { bankChangedAt: new Date(), ...(by && { bankChangedById: by.id, bankChangedByName: by.name }) } });
  return a;
}

/** Makes waiting accounts the ones that are paid into. The ones before them stay on record. */
export async function approveAccounts(tx: Db, accounts: { id: string; siteId: string }[], by: { id?: string; name: string }) {
  const now = new Date();
  for (const a of accounts) {
    await tx.siteBankAccount.updateMany({ where: { siteId: a.siteId, status: "APPROVED" }, data: { status: "REPLACED" } });
    const r = await tx.siteBankAccount.updateMany({ where: { id: a.id, status: "WAITING" }, data: { status: "APPROVED", decidedById: by.id ?? null, decidedByName: by.name, decidedAt: now } });
    if (r.count === 0) throw new Refused(409, GONE);
  }
}

/** Everyone who should know that money may go somewhere new, at the addresses we already had. */
async function tellSupplier(s: Supplier, site: { name: string; contactEmail: string | null }, text: string, by: string) {
  const to = [...new Set([s.contactEmail, site.contactEmail].flatMap(x => (x ? [x.toLowerCase()] : [])))];
  if (to.length === 0) return;
  const [org, others] = await Promise.all([prisma.organization.findUniqueOrThrow({ where: { id: s.organizationId }, select: { name: true } }), otherApprovers(s.organizationId, by)]);
  await Promise.all(to.map(async x => {
    const r = await sendEmail({ to: x, replyTo: others[0]?.email, subject: `${org.name} was given a new bank account for ${s.name}, ${site.name}`,
      text: `Hello ${x === s.contactEmail?.toLowerCase() ? s.contactName ?? s.name : s.name},\n\n${org.name} was given a new bank account for payments to ${s.name}, ${site.name}: ${text}. Nothing is paid into it until a second person at ${org.name} has approved it.\n\nIf that's right, there's nothing to do.\n\nIf you didn't ask for this, please ${others.length ? "reply to this email or phone" : "phone"} someone you know at ${org.name} straight away, because someone may be trying to redirect your payments.\n\n${org.name}` });
    if (r.sent === false) console.error("[site bank] supplier not told:", r.reason);
  }));
}

const entry = z.object({ bank: z.unknown(), how: z.string({ error: "Say how you were given this account" }).trim().min(3, "Say how you were given this account").max(300) });

export async function enterSiteAccount(o: { supplier: Supplier; orgName: string; actor: Actor; siteId: string; body: unknown; origin?: string }) {
  const p = entry.safeParse(o.body), { actor } = o;
  if (p.success === false) return fail(422, p.error.issues[0].message);
  const b = readBank(p.data.bank);
  if (b.ok === false) return fail(422, b.error);
  const r = await holding(o.supplier.id, async (tx, s) => {
    const site = await tx.supplierSite.findFirst({ where: { id: o.siteId, supplierId: s.id }, include: { bankAccounts: { where: { status: { in: ["WAITING", "APPROVED"] } } } } });
    if (!site) throw new Refused(404, "This site isn't there any more. Reload the page");
    if (s.status === "BLOCKED" || s.status === "INACTIVE") throw new Refused(422, `${s.name} isn't in use, so nobody is paying them. Bring them back into use first`);
    if (site.isMain) throw new Refused(422, "The main site is paid into the supplier's own account, so change it there");
    if (!site.getsPaid) throw new Refused(422, `${site.name} isn't paid into its own account. Edit the site and tick that first`);
    const waiting = site.bankAccounts.find(a => a.status === "WAITING"), now = site.bankAccounts.find(a => a.status === "APPROVED");
    if (waiting && waiting.enteredById !== actor.id) throw new Refused(409, `${waiting.enteredByName ?? "The supplier"} has already entered an account for ${site.name}. Approve or refuse that one first`);
    if (now && sameBank(now, b.details)) throw new Refused(422, `That's the account ${site.name} is already paid into`);
    return { s, site, a: await enterAccount(tx, s, site.id, b.details, actor, p.data.how) };
  });
  if (r.ok === false) return r;
  const { s, site, a } = r.value;
  await log(s, actor, site.name, "bank entered", "UPDATED", { account: accountText(a), how: p.data.how });
  // A supplier still in onboarding is approved as a whole, and nobody is told before that.
  if (s.status !== "ACTIVE") return { ok: true as const, asked: [] as string[], nobody: false };
  const [asked] = await Promise.all([
    askForSecondApproval({ organizationId: s.organizationId, orgName: o.orgName, supplier: s, asker: actor, why: "bank", site: site.name, origin: o.origin }).catch(e => { console.error("[site bank] nobody asked:", e); return { asked: [] as string[], found: 1 }; }),
    tellSupplier(s, site, accountText(a), actor.id).catch(e => console.error("[site bank] supplier not told:", e)),
  ]);
  return { ok: true as const, asked: asked.asked, nobody: asked.found === 0 };
}

const decision = z.object({ accountId: z.string().min(1).max(64), decision: z.enum(["approve", "refuse", "withdraw"]), reason: z.string().trim().max(500).optional() });

export async function decideSiteAccount(o: { supplier: Supplier; orgName: string; actor: Actor; siteId: string; body: unknown }) {
  const p = decision.safeParse(o.body), { actor } = o;
  if (p.success === false) return fail(422, "Choose what to do with this account");
  const d = p.data, reason = d.reason ?? "";
  if (d.decision === "refuse" && reason.length < 3) return fail(422, "Please say why");
  const r = await holding(o.supplier.id, async (tx, s) => {
    const a = await tx.siteBankAccount.findFirst({ where: { id: d.accountId, siteId: o.siteId, supplierId: s.id }, include: { site: true } });
    if (!a || a.status !== "WAITING") throw new Refused(409, GONE);
    if (d.decision === "withdraw" && a.enteredById !== actor.id) throw new Refused(403, "Only the person who entered it can take it back. You can refuse it");
    if (d.decision === "approve") {
      if (s.status === "BLOCKED" || s.status === "INACTIVE") throw new Refused(422, `${s.name} isn't in use, so there's nothing to pay into it`);
      const no = approveProblem(a, s, actor.id);
      if (no) throw new Refused(403, no);
      await approveAccounts(tx, [a], actor);
    } else await tx.siteBankAccount.update({ where: { id: a.id }, data: { status: d.decision === "refuse" ? "REFUSED" : "WITHDRAWN", reason: reason || null, decidedById: actor.id, decidedByName: actor.name, decidedAt: new Date() } });
    return { s, a };
  });
  if (r.ok === false) return r;
  const { s, a } = r.value, done = { approve: "bank approved", refuse: "bank refused", withdraw: "bank withdrawn" }[d.decision];
  await log(s, actor, a.site.name, done, d.decision === "approve" ? "APPROVED" : d.decision === "refuse" ? "REJECTED" : "UPDATED", { account: accountText(a), ...(a.enteredByName && { enteredBy: a.enteredByName }), ...(reason && { reason }) });
  if (d.decision === "approve") tellErp(s.id);
  // Invoices that were only waiting for an account go ahead now.
  if (d.decision === "approve") await rematchInvoicesForSupplier(s.id).catch(e => console.error("[site bank] invoices not re-checked:", e));
  if (a.enteredById && a.enteredById !== actor.id) {
    const who = await prisma.user.findFirst({ where: { id: a.enteredById, organizationId: s.organizationId }, select: { name: true, email: true } });
    if (who) await sendEmail({ to: who.email, subject: `The account for ${s.name}, ${a.site.name} was ${d.decision === "approve" ? "approved" : "refused"}`, text: `Hello ${who.name},\n\n${actor.name} ${d.decision === "approve" ? `approved the account you entered for ${s.name}, ${a.site.name} (${accountText(a)}). Its invoices are paid into it from now on.` : `refused the account you entered for ${s.name}, ${a.site.name} (${accountText(a)}).\n\nReason: ${reason}`}\n\n${o.orgName}` }).catch(() => {});
  }
  return { ok: true as const };
}

/** Who else has this account on file. The same account under two suppliers is either one company twice, or someone collecting another's money. */
async function alsoUsedBy(organizationId: string, supplierId: string, number: string): Promise<string[]> {
  const bare = (v: string | null | undefined) => (v ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), n = bare(number), other = { organizationId, id: { not: supplierId } };
  const [own, sites] = await Promise.all([
    prisma.supplier.findMany({ where: { ...other, OR: [{ bankAccountNumber: { not: null } }, { onboardingProfile: { isNot: null } }] }, select: { name: true, bankAccountNumber: true, onboardingProfile: { select: { accountNumber: true, iban: true } } }, take: 10_000 }),
    prisma.siteBankAccount.findMany({ where: { organizationId, supplierId: { not: supplierId }, status: { in: ["WAITING", "APPROVED"] }, number: n }, select: { site: { select: { supplier: { select: { name: true } } } } } }),
  ]);
  return [...new Set([...own.filter(x => [x.bankAccountNumber, x.onboardingProfile?.accountNumber, x.onboardingProfile?.iban].some(v => bare(v) === n)).map(x => x.name), ...sites.map(x => x.site.supplier.name)])];
}

/** Everything about a site's accounts, for someone who is about to approve or pay. Having looked is written down. */
export async function seeSiteAccounts(o: { supplier: Supplier; actor: Actor; siteId: string }) {
  const site = await prisma.supplierSite.findFirst({ where: { id: o.siteId, supplierId: o.supplier.id }, select: { name: true, bankAccounts: { where: { status: { in: ["WAITING", "APPROVED"] } } } } });
  if (!site) return fail(404, "This site isn't there any more. Reload the page");
  const of = (status: string) => site.bankAccounts.find(a => a.status === status), now = of("APPROVED"), waiting = of("WAITING");
  await log(o.supplier, o.actor, site.name, "bank seen", "VIEWED");
  return { ok: true as const, now: now ? bankLines(now) : null, waiting: waiting ? { lines: bankLines(waiting), also: await alsoUsedBy(o.supplier.organizationId, o.supplier.id, waiting.number) } : null };
}
