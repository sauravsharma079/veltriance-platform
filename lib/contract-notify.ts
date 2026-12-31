import { prisma } from "@/lib/prisma";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";

const QUIET = 15 * 60_000;
type News = "approved" | "returned" | "commented" | "changed" | "declined" | "signed";
const WORDS: Record<News, { subject: string; line: (by: string) => string }> = {
  approved: { subject: "Approved and sent for signature", line: by => `${by} approved it. Everyone who has to sign has been sent their link.` },
  returned: { subject: "Sent back to you", line: by => `${by} sent it back for changes.` },
  commented: { subject: "New comment", line: by => `${by} wrote a comment.` },
  changed: { subject: "Changes suggested", line: by => `${by} sent back a changed version of the text.` },
  declined: { subject: "Signature declined", line: by => `${by} declined to sign. It's back in negotiation, and any signatures already given no longer count.` },
  signed: { subject: "Signed by everyone", line: () => "Everyone has signed, and it's now in force." },
};

/** Tells the person who owns a contract what happened to it, unless they did it themselves. Never fails the thing it reports. */
export async function tellOwner(contractId: string, news: News, opts: { by: string; byId?: string; quote?: string; origin?: string }) {
  try {
    const c = await prisma.contract.findUnique({ where: { id: contractId }, select: { id: true, title: true, contractNumber: true, ownerId: true, owner: { select: { name: true, email: true, authId: true } }, organization: { select: { name: true } } } });
    if (!c || c.ownerId === opts.byId || !c.owner.authId) return;
    const w = WORDS[news];
    await sendEmail({ to: c.owner.email, subject: `${w.subject}: ${c.title}`, text: `Hello ${c.owner.name},\n\nAbout "${c.title}" (${c.contractNumber}):\n${w.line(opts.by)}${opts.quote ? `\n\n"${opts.quote.slice(0, 1000)}"` : ""}\n\nOpen the contract:\n${publicBaseUrl(opts.origin)}/dashboard/contracts/${c.id}\n\n${c.organization.name}` });
  } catch (e) { console.error("[contract email]", e instanceof Error ? e.name : "failed"); }
}

/** Whether they wrote a moment ago too, so a run of comments is one email. Ask before saving the new one. */
export const wroteJustNow = async (contractId: string, by: "SUPPLIER" | "US") =>
  (await prisma.contractComment.count({ where: { contractId, internal: false, authorType: by === "US" ? { in: ["BUYER", "AGENT"] } : "SUPPLIER", createdAt: { gte: new Date(Date.now() - QUIET) } } })) > 0;
export const savedJustNow = async (contractId: string) =>
  (await prisma.contractVersion.count({ where: { contractId, source: { not: "SUPPLIER" }, versionNumber: { gt: 1 }, createdAt: { gte: new Date(Date.now() - QUIET) } } })) > 0;

/** Tells the supplier's people there's something new to read. Their link isn't kept anywhere, so they're pointed to the one they have. */
export async function tellSupplier(contractId: string, news: "comment" | "version") {
  try {
    const c = await prisma.contract.findUnique({ where: { id: contractId }, select: { title: true, contractNumber: true, status: true, organization: { select: { name: true } }, signatories: { where: { party: "SUPPLIER", invitedAt: { not: null }, status: "PENDING" }, select: { name: true, email: true } } } });
    if (!c || !(c.status === "NEGOTIATION" || (news === "comment" && c.status === "PENDING_SIGNATURE"))) return;
    await Promise.all(c.signatories.map(s => sendEmail({ to: s.email, subject: `${news === "comment" ? "New comment" : "New version to read"}: ${c.title}`, text: `Hello ${s.name},\n\n${c.organization.name} ${news === "comment" ? "replied about" : "changed the text of"} "${c.title}" (${c.contractNumber}).\n\nOpen it with the personal link in our earlier email. If you can't find it, ask your contact at ${c.organization.name} to send it again.\n\n${c.organization.name}` })));
  } catch (e) { console.error("[contract email]", e instanceof Error ? e.name : "failed"); }
}

/** The signing page promises this. */
export async function tellSigners(contractId: string) {
  try {
    const c = await prisma.contract.findUnique({ where: { id: contractId }, select: { title: true, contractNumber: true, organization: { select: { name: true } }, signatories: { select: { name: true, email: true } } } });
    if (!c) return;
    await Promise.all(c.signatories.map(s => sendEmail({ to: s.email, subject: `Signed by everyone: ${c.title}`, text: `Hello ${s.name},\n\nEveryone has now signed "${c.title}" (${c.contractNumber}), and it's in force.\n\nThe link you signed with still opens the agreement, so keep that email if you want to read it again.\n\n${c.organization.name}` })));
  } catch (e) { console.error("[contract email]", e instanceof Error ? e.name : "failed"); }
}
