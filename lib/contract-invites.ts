import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { newSigningToken, signingUrl } from "@/lib/contracts";

/** What the team is told about a send. `link` is there only when the signatory is the very person asking. */
export type InviteResult = { signatoryId: string; name: string; email: string; party: string; emailed: boolean; emailNote?: string; link?: string };

/**
 * Emails a signatory a fresh personal link; any earlier one stops working. Whoever holds the link can sign as that
 * person, so it goes to their mailbox and nowhere else: colleagues only learn whether the email went out.
 * `invitedAt` is set only when it did, so the page can keep showing who is still waiting for theirs.
 */
export async function inviteSignatory(opts: {
  signatory: { id: string; name: string; email: string; party: string };
  contract: { title: string; contractNumber: string };
  orgName: string; origin: string; purpose: "negotiate" | "sign";
  /** The signed-in user's own address: they may open their own link even when the email fails. */
  viewerEmail: string;
  /** The link they already have, put back if this send fails, so a failed resend doesn't leave them with nothing. */
  previous?: { tokenHash: string; invitedAt: Date | null };
}): Promise<InviteResult> {
  const { signatory: s } = opts;
  const { token, tokenHash } = newSigningToken();
  await prisma.contractSignatory.update({ where: { id: s.id }, data: { tokenHash, invitedAt: new Date() } });
  const link = signingUrl(token, opts.origin);

  const text = opts.purpose === "sign"
    ? `Hello ${s.name},\n\n${opts.orgName} has asked you to review and sign "${opts.contract.title}" (${opts.contract.contractNumber}).\n\nOpen the agreement here:\n${link}\n\nThis link is personal to you — please don't forward it.\n\n${opts.orgName}`
    : `Hello ${s.name},\n\n${opts.orgName} has shared a draft of "${opts.contract.title}" (${opts.contract.contractNumber}) with you for review.\n\nYou can read it, comment, and suggest changes here:\n${link}\n\nThis link is personal to you — please don't forward it.\n\n${opts.orgName}`;
  const sent = await sendEmail({ to: s.email, subject: `${opts.purpose === "sign" ? "Please sign" : "For your review"}: ${opts.contract.title}`, text });

  const own = ownsLink(s, opts.viewerEmail);
  if (sent.sent === false) {
    // Only if nobody has issued another link in the meantime.
    await prisma.contractSignatory.updateMany({ where: { id: s.id, tokenHash }, data: opts.previous && !own ? opts.previous : { invitedAt: null } });
  }
  return { signatoryId: s.id, name: s.name, email: s.email, party: s.party, emailed: sent.sent, ...(sent.sent === false && { emailNote: sent.reason, ...(own && { link }) }) };
}

export function ownsLink(s: { party: string; email: string }, viewerEmail: string): boolean {
  return s.party === "BUYER" && s.email.toLowerCase() === viewerEmail.toLowerCase();
}

/** A colleague's address must never receive the supplier's link: they'd be able to sign for the other side. */
export async function supplierSideProblem(organizationId: string, emails: string[]): Promise<string | null> {
  if (emails.length === 0) return null;
  const member = await prisma.user.findFirst({ where: { organizationId, OR: emails.map(e => ({ email: { equals: e.replace(/([\\%_])/g, "\\$1"), mode: "insensitive" as const } })) }, select: { email: true } });
  return member ? `${member.email} belongs to someone in your own workspace, so it can't be used for the supplier. Use the supplier's own address.` : null;
}
