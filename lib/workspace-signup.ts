import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { companyDomain, homeDomain, nameFromDomain } from "@/lib/company-email";
import { sendEmail } from "@/lib/email";
import { errorDetail } from "@/lib/errors";
import { day } from "@/lib/format";
import { ALL_MODULES } from "@/lib/license-catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import { isReservedSlug, isValidSlug } from "@/lib/tenant";
import { TRIAL_DAYS, TRIAL_PLAN, trialEnd } from "@/lib/trial";
import { emailTaken, workspaceOrigin } from "@/lib/user-invite";

// A company opens its own workspace: they give a work email, prove it's theirs with the link we send, choose a password, and
// only then does the workspace exist. So nobody can open one in another company's name, and a typing slip leaves nothing behind.

const HOUR = 3_600_000, LASTS_HOURS = 24, RESEND_AFTER_MS = 60_000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type Asked = { sent: true } | { sent: false; status: 422 | 429 | 502; error: string };

/** The answer on screen is the same whether or not the company or person is already here. Only their mailbox is told. */
export async function askForWorkspace(o: { companyName: string; personName: string; email: string; origin: string }): Promise<Asked> {
  const email = o.email.trim().toLowerCase(), company = companyDomain(email);
  if (company.ok === false) return { sent: false, status: 422, error: company.error };
  const before = await prisma.workspaceSignup.findUnique({ where: { email }, select: { sentAt: true } });
  if (before && Date.now() - before.sentAt.getTime() < RESEND_AFTER_MS) return { sent: false, status: 429, error: "We've just sent you an email. Wait a minute before asking for another" };

  const token = randomBytes(32).toString("base64url"), now = new Date();
  const row = { companyName: o.companyName, personName: o.personName, domain: company.domain, tokenHash: hash(token), sentAt: now, expiresAt: new Date(now.getTime() + LASTS_HOURS * HOUR), completedAt: null };
  await prisma.workspaceSignup.upsert({ where: { email }, create: { email, ...row }, update: row });

  const base = workspaceOrigin(o.origin), already = await alreadyHere(email, company.domain);
  const text = already === "person"
    ? `Hello ${o.personName},\n\nSomeone asked for a new Ocriwa workspace with this address, but it already has an account or an invitation.\n\nSign in here:\n${base}/login\n\nIf you don't know your password, choose a new one here:\n${base}/forgot-password\n\nIf this wasn't you, you can ignore this email.`
    : already
      ? `Hello ${o.personName},\n\n${already.name} already has an Ocriwa workspace, so you don't need a new one. Ask ${already.admins || "your colleagues in procurement"} to invite you, and you'll get an email with a link to join.\n\nIf this wasn't you, you can ignore this email.`
      : `Hello ${o.personName},\n\nConfirm your email address to open the Ocriwa workspace for ${o.companyName}:\n${base}/create-organization/confirm?token=${token}\n\nYou'll choose a password and go straight in. Your ${TRIAL_DAYS}-day free trial starts then, and includes every part of Ocriwa.\n\nThe link works for ${LASTS_HOURS} hours. If this wasn't you, you can ignore this email and nothing will be created.`;
  const mail = await sendEmail({ to: email, subject: already ? "Your Ocriwa workspace" : `Confirm your email to open ${o.companyName} on Ocriwa`, text });
  if (mail.sent === false) {
    await prisma.workspaceSignup.updateMany({ where: { email, tokenHash: row.tokenHash }, data: { sentAt: new Date(0) } }); // nothing went out, so they can try again at once
    return { sent: false, status: 502, error: `We couldn't send your confirmation email: ${mail.reason}. Please try again, or write to info@veltriance.com` };
  }
  return { sent: true };
}

async function alreadyHere(email: string, domain: string): Promise<"person" | { name: string; admins: string } | null> {
  if (await emailTaken(email)) return "person";
  const people = { where: { NOT: { inviteStatus: "INACTIVE" } }, select: { name: true, email: true, role: true }, orderBy: { createdAt: "asc" } } as const;
  const org = await prisma.organization.findUnique({ where: { emailDomain: domain }, select: { name: true, users: people } })
    // Workspaces from before sign-up asked for a company address have no domain on record, so their people show whose they are.
    ?? (await prisma.organization.findMany({
      where: { emailDomain: null, users: { some: { email: { endsWith: `@${domain}`, mode: "insensitive" }, NOT: { inviteStatus: "INACTIVE" } } } },
      select: { name: true, users: people }, orderBy: { createdAt: "asc" },
    })).find(o => homeDomain(o.users.map(u => u.email)) === domain);
  return org ? { name: org.name, admins: org.users.filter(u => u.role === "ADMIN").slice(0, 3).map(u => u.name).join(" or ") } : null;
}

/** What the link is for, or null when it's wrong, used or too old. */
export async function readSignup(token: string) {
  const s = token ? await prisma.workspaceSignup.findUnique({ where: { tokenHash: hash(token) } }) : null;
  return s && !s.completedAt && s.expiresAt > new Date() ? s : null;
}

export class SignupProblem extends Error {}
const OLD_LINK = "This link has expired or been used already. Start again and we'll send a new one";

/** Creates the workspace, its first Admin and their sign-in. All of it, or none of it. */
export async function openWorkspace(o: { token: string; password: string; currency: string; origin: string }): Promise<{ email: string; slug: string }> {
  const s = await readSignup(o.token);
  if (!s) throw new SignupProblem(OLD_LINK);
  if (await alreadyHere(s.email, s.domain)) throw new SignupProblem("You or your company already have a workspace on Ocriwa. Sign in, or ask a colleague who uses it to invite you");
  // Whoever gets here first uses the link up, so pressing twice can't open two.
  if (!(await prisma.workspaceSignup.updateMany({ where: { id: s.id, completedAt: null }, data: { completedAt: new Date() } })).count) throw new SignupProblem(OLD_LINK);
  let madeSignIn: string | null = null;
  const auth = createAdminClient().auth.admin;
  try {
    const made = await auth.createUser({ email: s.email, password: o.password, email_confirm: true, user_metadata: { name: s.personName } });
    let authId = made.data?.user?.id ?? null;
    madeSignIn = authId;
    if (!authId) {
      if (!/already|registered|exists/i.test(`${made.error?.code} ${made.error?.message}`)) throw made.error ?? new Error("No sign-in was returned");
      authId = await adoptSignIn(s.email, o.password);
    }
    const slug = await freeSlug(s.domain), ends = trialEnd();
    await prisma.organization.create({ data: {
      name: s.companyName, slug, emailDomain: s.domain, plan: TRIAL_PLAN, licenseExpiresAt: ends, licensedModules: ALL_MODULES,
      users: { create: { authId, email: s.email, name: s.personName, role: "ADMIN", currency: o.currency, onboardingComplete: true } },
    } });
    const base = workspaceOrigin(o.origin);
    await sendEmail({ to: s.email, subject: `${s.companyName} is ready on Ocriwa`, text: `Hello ${s.personName},\n\nYour workspace is open. Sign in any time at:\n${base}/login\n\nYour free trial includes every part of Ocriwa and runs until ${day(ends)}. To keep going after that, write to info@veltriance.com.\n\nGood first steps: add your suppliers, invite your team, and set who approves what. They're listed on your home page.` });
    return { email: s.email, slug };
  } catch (e) {
    if (madeSignIn) await auth.deleteUser(madeSignIn).catch(x => console.error("[signup] leftover sign-in:", errorDetail(x)));
    await prisma.workspaceSignup.update({ where: { id: s.id }, data: { completedAt: null } });
    throw e;
  }
}

/** A sign-in from an earlier attempt that belongs to nobody here. The mailbox's owner has just proved it's theirs, so it gets their new password. */
async function adoptSignIn(email: string, password: string): Promise<string> {
  const auth = createAdminClient().auth.admin;
  const id = (await auth.generateLink({ type: "magiclink", email })).data?.user?.id;
  if (!id || await prisma.user.findFirst({ where: { authId: { endsWith: id } }, select: { id: true } })) throw new SignupProblem("That email address already belongs to an Ocriwa account. Sign in instead");
  const { error } = await auth.updateUserById(id, { password, email_confirm: true });
  if (error) throw error;
  return id;
}

async function freeSlug(domain: string): Promise<string> {
  const from = nameFromDomain(domain), base = isValidSlug(from) && !isReservedSlug(from) ? from : `${from}-co`;
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await prisma.organization.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  return `${base}-${randomBytes(3).toString("hex")}`;
}
