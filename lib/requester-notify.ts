import { sendEmail } from "@/lib/email";
import { tellChannel } from "@/lib/integrations/chat";
import { prisma } from "@/lib/prisma";
import { tellWatchers } from "@/lib/watchers";

const host = () => (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "app.veltriance.com").replace(/^https?:\/\//, "");

/** Why an approved order hasn't gone to the supplier yet. */
export type Held = { why: "supplier" | "price" | "onboarding" | "sending" | "yours" | "higher" | "contract"; supplier?: string };
const WAITING = (h: Held) => ({
  supplier: "Procurement is choosing a supplier, and then it goes out.",
  price: `Procurement is confirming the price${h.supplier ? ` with ${h.supplier}` : ""}, and then it goes out.`,
  onboarding: `${h.supplier} is still being set up as a supplier. The order goes to them as soon as they're approved, and we'll tell you.`,
  yours: `You chose to send this one yourself. Send it to ${h.supplier ?? "the supplier"} now, then open the order and mark it as sent.`,
  contract: `It needs a signed contract with ${h.supplier ?? "the supplier"} first. Procurement is on it, and the order goes out as soon as everyone has signed.`,
  higher: "It costs more than was approved, so someone is deciding whether to agree to that before it goes out.",
  sending: `It couldn't be sent to ${h.supplier ?? "the supplier"} by itself, so Procurement is sending it.`,
})[h.why];

/** Closes the loop with whoever asked for something, who otherwise never hears what happened to it, and with anyone following it. */
export async function tellRequester(
  req: { id: string; requisitionNumber: string; title: string; requestor: { name: string; email: string } },
  outcome: "approved" | "rejected" | "sourcing" | "ordered",
  extra: { by?: string; comment?: string; poNumber?: string; supplier?: string; signed?: boolean; waived?: boolean; held?: Held[] } = {},
) {
  const name = req.requestor.name, waiting = [...new Set((extra.held ?? []).map(WAITING))].join("\n");
  const text = {
    approved: `Hello ${name},\n\nGood news — your request "${req.title}" (${req.requisitionNumber}) has been approved.${extra.poNumber ? `\n\n${extra.poNumber.includes(",") ? `Purchase orders ${extra.poNumber} have been raised (one per supplier).` : `Purchase order ${extra.poNumber} has been raised.`}` : ""}${waiting ? `\n\n${waiting}` : ""}\n\nTrack it here: https://${host()}/requisitions\n`,
    rejected: `Hello ${name},\n\nYour request "${req.title}" (${req.requisitionNumber}) was not approved${extra.by ? ` by ${extra.by}` : ""}.${extra.comment ? `\n\nTheir comment: ${extra.comment}` : ""}\n\nIf you'd still like this, raise it again — everything you entered will be pre-filled, so you only need to change what the comment above asks for:\nhttps://${host()}/intake/form?clone=${req.id}\n`,
    sourcing: `Hello ${name},\n\nYour request "${req.title}" (${req.requisitionNumber}) has been approved.${extra.poNumber ? ` ${extra.poNumber} ${extra.poNumber.includes(",") ? "have" : "has"} been raised for what already had a supplier, and suppliers are being asked to quote on the rest.` : " Suppliers are being asked to quote next, and Procurement picks the best offer."} You don't need to do anything.${waiting ? `\n\n${waiting}` : ""}\n\nWe'll let you know when ${extra.poNumber ? "the rest is ordered" : "an order is placed"}: https://${host()}/requisitions\n`,
    ordered: `Hello ${name},\n\n${extra.supplier ? `Purchase order ${extra.poNumber ?? ""} for "${req.title}" (${req.requisitionNumber}) has been sent to ${extra.supplier}${extra.waived ? "" : `, ${extra.signed ? "now that the contract is signed" : "who is now an approved supplier"}`}.` : `We've chosen a supplier for "${req.title}" (${req.requisitionNumber}) and raised purchase order ${extra.poNumber ?? ""}.`}${waiting ? `\n\n${waiting}` : ""}\n\nTrack it here: https://${host()}/requisitions\n`,
  }[outcome];
  await sendEmail({ to: req.requestor.email, subject: `${req.requisitionNumber} ${outcome === "rejected" ? "not approved" : outcome === "sourcing" ? "approved, now getting quotes" : outcome}: ${req.title}`, text }).catch(() => {});
  // An order going out is news of its own, and what somebody wrote when turning it down is between them.
  if (outcome !== "ordered") {
    const org = (await prisma.requisition.findUnique({ where: { id: req.id }, select: { organizationId: true } }))?.organizationId;
    if (org) tellChannel(org, { title: outcome === "rejected" ? "A request wasn't approved" : "A request was approved", text: `"${req.title}" (${req.requisitionNumber}) from ${name}.${outcome === "sourcing" ? " Suppliers are being asked to quote next." : extra.poNumber ? ` Order ${extra.poNumber}.` : ""}`, path: `/requisitions/${req.id}`, button: "Open the request" });
  }
  await tellWatchers(req.id, outcome).catch(e => console.error("[watchers] not told:", e));
}
