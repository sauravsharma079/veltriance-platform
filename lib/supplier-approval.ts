import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";

// Bank details or a contact email one colleague changed are approved by another. These find that other person, and warn the supplier.

/** Everyone else here who can approve a supplier and has signed in, buyers first. */
export const otherApprovers = (organizationId: string, notId: string) =>
  prisma.user.findMany({ where: { organizationId, id: { not: notId }, role: { in: ["PROCUREMENT", "ADMIN"] }, authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, orderBy: [{ role: "desc" }, { name: "asc" }], select: { id: true, name: true, email: true } });

/** Emails them. Returns the names of those it reached. */
export async function askForSecondApproval(o: { organizationId: string; orgName: string; supplier: { id: string; name: string }; asker: { id: string; name: string }; why: "bank" | "email"; /** When it's the account of one of their sites. */ site?: string; origin?: string }): Promise<{ asked: string[]; found: number }> {
  const team = await otherApprovers(o.organizationId, o.asker.id), link = `${publicBaseUrl(o.origin)}/dashboard/suppliers/${o.supplier.id}${o.site ? "#sites" : ""}`, whom = `${o.supplier.name}${o.site ? `, ${o.site}` : ""}`;
  const sent = await Promise.all(team.map(async u => (await sendEmail({
    to: u.email, subject: o.site ? `Please check the new bank account for ${whom}` : `Please check and approve ${whom}`,
    text: `Hello ${u.name},\n\n${o.asker.name} ${o.why === "bank" ? o.site ? "entered a bank account" : "entered the bank details" : "changed the contact email"} for ${whom}, so someone else has to approve ${o.site ? "it" : "them"}.\n\nBefore you approve, confirm the ${o.why === "bank" ? "account" : "new address and the bank account"} with the supplier by phone, on a number you already know.\n\n${o.site ? "Nothing is paid into it until you do. Review it" : "Review them"} here:\n${link}\n\n${o.orgName}`,
  })).sent ? u.name : null));
  return { asked: sent.filter((n): n is string => !!n), found: team.length };
}

/** Tells the address we had for a supplier that it was replaced. It never says by what, and replies go to someone who didn't do it. */
export async function tellOldAddress(o: { organizationId: string; supplier: { name: string; contactName: string | null }; to: string; changedBy?: string }): Promise<void> {
  const [org, others] = await Promise.all([prisma.organization.findUniqueOrThrow({ where: { id: o.organizationId }, select: { name: true } }), otherApprovers(o.organizationId, o.changedBy ?? "")]);
  const r = await sendEmail({
    to: o.to, replyTo: others[0]?.email, subject: `${org.name} changed its contact address for ${o.supplier.name}`,
    text: `Hello ${o.supplier.contactName ?? o.supplier.name},\n\n${org.name} has changed the email address it uses for ${o.supplier.name}. Orders, links and other messages no longer come to this address.\n\nIf you asked for this, there's nothing to do.\n\nIf you didn't expect it, please ${others.length ? "reply to this email or phone" : "phone"} someone you know at ${org.name} straight away, because someone may be trying to redirect your payments.\n\n${org.name}`,
  });
  if (r.sent === false) console.error("[supplier] old address not told:", r.reason);
}
