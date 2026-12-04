import { sendEmail } from "@/lib/email";

const host = () => (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "app.veltriance.com").replace(/^https?:\/\//, "");

/** Closes the loop with whoever asked for something, who otherwise never hears what happened to it. */
export async function tellRequester(
  req: { id: string; requisitionNumber: string; title: string; requestor: { name: string; email: string } },
  outcome: "approved" | "rejected" | "sourcing" | "ordered",
  extra: { by?: string; comment?: string; poNumber?: string } = {},
) {
  const name = req.requestor.name;
  const text = {
    approved: `Hello ${name},\n\nGood news — your request "${req.title}" (${req.requisitionNumber}) has been approved.${extra.poNumber ? `\n\n${extra.poNumber.includes(",") ? `Purchase orders ${extra.poNumber} have been raised (one per supplier).` : `Purchase order ${extra.poNumber} has been raised.`}` : ""}\n\nTrack it here: https://${host()}/dashboard/requisitions\n`,
    rejected: `Hello ${name},\n\nYour request "${req.title}" (${req.requisitionNumber}) was not approved${extra.by ? ` by ${extra.by}` : ""}.${extra.comment ? `\n\nTheir comment: ${extra.comment}` : ""}\n\nIf you'd still like this, raise it again — everything you entered will be pre-filled, so you only need to change what the comment above asks for:\nhttps://${host()}/dashboard/intake/form?clone=${req.id}\n`,
    sourcing: `Hello ${name},\n\nYour request "${req.title}" (${req.requisitionNumber}) has been approved. Because of its value it's going out for competitive quotes first, so the best offer is chosen — you don't need to do anything.\n\nWe'll let you know when an order is placed: https://${host()}/dashboard/requisitions\n`,
    ordered: `Hello ${name},\n\nWe've chosen a supplier for "${req.title}" (${req.requisitionNumber}) and raised purchase order ${extra.poNumber ?? ""}.\n\nTrack it here: https://${host()}/dashboard/requisitions\n`,
  }[outcome];
  await sendEmail({ to: req.requestor.email, subject: `${req.requisitionNumber} ${outcome === "rejected" ? "not approved" : outcome === "sourcing" ? "approved — going out for quotes" : outcome}: ${req.title}`, text }).catch(() => {});
}
