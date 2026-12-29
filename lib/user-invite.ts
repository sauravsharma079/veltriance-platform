import { randomBytes } from "crypto";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { publicBaseUrl } from "@/lib/contracts";

/** `link` is only present when the email didn't go out: it signs in whoever opens it, so nobody else sees it otherwise. */
const refused = (e: { message: string } | null) => { console.error("[invite] sign-in service:", e?.message ?? "no link returned"); return new Error("The invitation link couldn't be created"); };

export type InviteOutcome = { emailed: boolean; link?: string; emailNote?: string };

/** Addresses are compared without case: "Ana@x.com" and "ana@x.com" are one mailbox and one sign-in. */
export async function emailTaken(email: string): Promise<boolean> {
  return !!(await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: "insensitive" } }, select: { id: true } }));
}

/**
 * The invitation link must open on the workspace's own address, because the session cookie
 * it creates is tied to that host. Vercel's internal *.vercel.app address isn't one a user
 * should ever be sent to, so that (and only that) is swapped for the public domain.
 */
export function workspaceOrigin(origin: string): string {
  return /\.vercel\.app(:\d+)?$/.test(new URL(origin).host) ? publicBaseUrl() : origin.replace(/\/$/, "");
}

/**
 * Creates a fresh invitation for a user stub and emails it through Resend.
 *
 * We used to call supabase.auth.admin.inviteUserByEmail: that sends through Supabase's own
 * mail service, which is rate-limited to a couple of messages an hour and won't deliver to
 * outside addresses until custom SMTP is set up — and it is separate from our Resend
 * configuration. Instead we ask Supabase only for a one-time token (generateLink, which
 * sends nothing) and put it in our own link, which /auth/accept-invite verifies server-side.
 *
 * If the email can't be sent, the link is returned so an admin can pass it on.
 */
export async function sendUserInvite(opts: {
  user: { id: string; email: string; name: string };
  organization: { slug: string; name: string };
  origin: string;
  invitedBy: string;
}): Promise<InviteOutcome> {
  const inviteToken = randomBytes(32).toString("hex");
  await prisma.user.update({ where: { id: opts.user.id }, data: { inviteToken, invitedAt: new Date() } });

  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = opts.user.email.toLowerCase();
  let type: "invite" | "magiclink" = "invite";
  let res = await admin.auth.admin.generateLink({ type: "invite", email, options: { data: { name: opts.user.name, organizationSlug: opts.organization.slug, organizationName: opts.organization.name } } });
  // Someone who already has a sign-in (e.g. from an earlier attempt) can't be "invited" again.
  if (res.error && /already|registered|exists/i.test(res.error.message)) {
    type = "magiclink";
    res = await admin.auth.admin.generateLink({ type: "magiclink", email });
    const authId = res.data?.user?.id;
    if (res.error || !authId) throw refused(res.error);
    // This link signs in as whoever owns that sign-in, so it must never be made for somebody else's account.
    if (await prisma.user.findFirst({ where: { OR: [{ authId }, { authId: { endsWith: authId } }], id: { not: opts.user.id } }, select: { id: true } })) throw new Error("That email address already belongs to a Veltriance account. Use a different one.");
    // A leftover sign-in nobody uses: whoever set its password must not keep it once the invited person joins.
    const reset = await admin.auth.admin.updateUserById(authId, { password: randomBytes(24).toString("base64url") });
    if (reset.error) throw refused(reset.error);
    res = await admin.auth.admin.generateLink({ type: "magiclink", email });
  }
  const hashed = res.data?.properties?.hashed_token;
  if (res.error || !hashed) throw refused(res.error);

  const link = `${workspaceOrigin(opts.origin)}/auth/accept-invite?token_hash=${encodeURIComponent(hashed)}&type=${type}&token=${inviteToken}`;
  const sent = await sendEmail({
    to: opts.user.email,
    subject: `${opts.invitedBy} invited you to ${opts.organization.name} on Veltriance`,
    text: `Hello ${opts.user.name},\n\n${opts.invitedBy} has invited you to join ${opts.organization.name} on Veltriance.\n\nAccept your invitation and set up your account here:\n${link}\n\nThis link can be used once and expires soon. If it stops working, ask ${opts.invitedBy} to send a new invitation.\n\n${opts.organization.name}`,
  });
  return sent.sent === false ? { emailed: false, link, emailNote: sent.reason } : { emailed: true };
}
