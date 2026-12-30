import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";

/** Emails a supplier for an agent and keeps a copy on their record. Replies go to a real person, not to a machine. */
export async function writeToSupplier(o: { organizationId: string; supplierId: string; to: string; subject: string; body: string; from: string }) {
  const buyer = (role: "PROCUREMENT" | "ADMIN") => prisma.user.findFirst({ where: { organizationId: o.organizationId, role, authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, orderBy: { createdAt: "asc" }, select: { email: true } });
  const [org, person] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: o.organizationId }, select: { name: true } }),
    prisma.supplier.findUnique({ where: { id: o.supplierId }, select: { assignedUser: { select: { email: true } } } }).then(async s => s?.assignedUser ?? await buyer("PROCUREMENT") ?? buyer("ADMIN")),
  ]);
  const sent = await sendEmail({ to: o.to, subject: o.subject, text: `${o.body}\n\n${org.name}`, replyTo: person?.email });
  if (sent.sent === false) throw new Error(`The email to ${o.to} didn't go out: ${sent.reason}`);
  await prisma.supplierMessage.create({ data: { supplierId: o.supplierId, fromPortal: false, senderName: o.from, subject: o.subject, body: o.body } });
}
