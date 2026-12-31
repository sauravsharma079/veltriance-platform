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

/**
 * Tells invited suppliers what changed after they were asked. Their link isn't kept anywhere, so they're pointed to the one they have.
 * Never says who else was asked, who won, or at what price.
 */
export async function tellBidders(opts: { eventId: string; news: "extended" | "cancelled" | "not-chosen"; orgName: string }) {
  try {
    const e = await prisma.sourcingEvent.findUnique({ where: { id: opts.eventId }, select: { title: true, eventNumber: true, deadline: true, awardedInviteId: true, invites: { where: { invitedAt: { not: null }, status: { not: "DECLINED" } }, select: { id: true, name: true, contactName: true, email: true, status: true } } } });
    if (!e) return;
    const to = opts.news === "not-chosen" ? e.invites.filter(i => i.status === "SUBMITTED" && i.id !== e.awardedInviteId) : e.invites;
    const about = `"${e.title}" (${e.eventNumber})`;
    const words = {
      extended: { subject: `More time to quote: ${e.title}`, line: `There's more time to quote for ${about}. Quotes are now due by ${e.deadline?.toUTCString()}.\n\nUse the personal link in our earlier email. If you've already sent a quote you don't need to do anything, though you can still change it.` },
      cancelled: { subject: `No longer needed: ${e.title}`, line: `We've cancelled our request for quotes for ${about}, so there's nothing more for you to do. Thank you for your time.` },
      "not-chosen": { subject: `Your quote for ${e.title}`, line: `Thank you for your quote for ${about}. We've chosen another supplier this time.` },
    }[opts.news];
    await Promise.all(to.map(i => sendEmail({ to: i.email, subject: words.subject, text: `Hello ${i.contactName ?? i.name},\n\n${words.line}\n\n${opts.orgName}` })));
  } catch (e) { console.error("[bid email]", e instanceof Error ? e.name : "failed"); }
}
