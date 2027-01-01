import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { NOT_DEACTIVATED } from "@/lib/user-status";

const host = () => (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "app.veltriance.com").replace(/^https?:\/\//, "");
const NEWS = { submitted: "has been submitted", approved: "has been approved", rejected: "was not approved", sourcing: "has been approved and is going out for quotes", ordered: "has been ordered" } as const;

/** Tells the people a watcher rule put on this request what happened to it. They have nothing to do, and the message says so. */
export async function tellWatchers(requisitionId: string, news: keyof typeof NEWS) {
  const r = await prisma.requisition.findUnique({ where: { id: requisitionId }, select: { id: true, requisitionNumber: true, title: true, totalAmount: true, currency: true, requestor: { select: { name: true } }, watchers: { where: { user: NOT_DEACTIVATED }, select: { why: true, user: { select: { name: true, email: true } } } } } });
  if (!r?.watchers.length) return;
  const amount = Number(r.totalAmount) > 0 ? ` for ${money(Number(r.totalAmount), r.currency)}` : "";
  await Promise.all(r.watchers.map(w => sendEmail({
    to: w.user.email, subject: `${r.requisitionNumber} ${NEWS[news]}: ${r.title}`,
    text: `Hello ${w.user.name},\n\n${r.requestor.name}'s request "${r.title}" (${r.requisitionNumber})${amount} ${NEWS[news]}.\n\nYou don't need to do anything. You're kept informed${w.why ? ` because of the rule "${w.why}"` : ""}.\n\nOpen it here: https://${host()}/dashboard/requisitions/${r.id}\n`,
  }).catch(() => null)));
}
