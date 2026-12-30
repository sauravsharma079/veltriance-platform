import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";

// Bank details one colleague entered are approved by another. These find that other person and ask them.

/** Everyone else here who can approve a supplier and has signed in, buyers first. */
export const otherApprovers = (organizationId: string, notId: string) =>
  prisma.user.findMany({ where: { organizationId, id: { not: notId }, role: { in: ["PROCUREMENT", "ADMIN"] }, authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, orderBy: [{ role: "desc" }, { name: "asc" }], select: { id: true, name: true, email: true } });

/** Emails them. Returns the names of those it reached. */
export async function askForSecondApproval(o: { organizationId: string; orgName: string; supplier: { id: string; name: string }; asker: { id: string; name: string }; origin?: string }): Promise<{ asked: string[]; found: number }> {
  const team = await otherApprovers(o.organizationId, o.asker.id), link = `${publicBaseUrl(o.origin)}/dashboard/suppliers/${o.supplier.id}`;
  const sent = await Promise.all(team.map(async u => (await sendEmail({
    to: u.email, subject: `Please check and approve ${o.supplier.name}`,
    text: `Hello ${u.name},\n\n${o.asker.name} entered the bank details for ${o.supplier.name}, so someone else has to approve them.\n\nBefore you approve, confirm the account with the supplier by phone, on a number you already know.\n\nReview them here:\n${link}\n\n${o.orgName}`,
  })).sent ? u.name : null));
  return { asked: sent.filter((n): n is string => !!n), found: team.length };
}
