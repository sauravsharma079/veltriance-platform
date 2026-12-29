import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { newSigningToken } from "@/lib/contracts";
import { supplierSideProblem } from "@/lib/contract-invites";
import { bidUrl } from "@/lib/sourcing";

/** What the team is told about a send. Never the link: whoever holds it can bid as that supplier. */
export type BidInvite = { inviteId: string; name: string; email: string; emailed: boolean; emailNote?: string };

/**
 * Emails an invited supplier a fresh personal bid link; any earlier one stops working. `invitedAt` is set only when the
 * email went out, so the page can show who is still waiting. A failed resend puts back the link they already had.
 */
export async function sendBidInvite(opts: {
  invite: { id: string; name: string; contactName: string | null; email: string; tokenHash: string; invitedAt: Date | null };
  event: { organizationId: string; title: string; eventNumber: string; type: string; deadline: Date | null };
  orgName: string; origin: string;
}): Promise<BidInvite> {
  const { invite, event } = opts, told = { inviteId: invite.id, name: invite.name, email: invite.email };
  if (await supplierSideProblem(event.organizationId, [invite.email])) return { ...told, emailed: false, emailNote: "that address belongs to someone in your own workspace" };
  const { token, tokenHash } = newSigningToken();
  await prisma.sourcingInvite.update({ where: { id: invite.id }, data: { tokenHash, invitedAt: new Date() } });
  const due = event.deadline ? ` The deadline to respond is ${event.deadline.toUTCString()}.` : "";
  const text = `Hello ${invite.contactName ?? invite.name},\n\n${opts.orgName} invites you to respond to a ${event.type}: "${event.title}" (${event.eventNumber}).${due}\n\nView the requirements and submit your quote here:\n${bidUrl(token, opts.origin)}\n\nThis link is personal to you — please don't forward it.\n\n${opts.orgName}`;
  const sent = await sendEmail({ to: invite.email, subject: `Invitation to quote: ${event.title}`, text });
  if (sent.sent === false) {
    // Only if nobody has issued another link in the meantime.
    await prisma.sourcingInvite.updateMany({ where: { id: invite.id, tokenHash }, data: invite.invitedAt ? { tokenHash: invite.tokenHash, invitedAt: invite.invitedAt } : { invitedAt: null } });
    return { ...told, emailed: false, emailNote: sent.reason };
  }
  return { ...told, emailed: true };
}
