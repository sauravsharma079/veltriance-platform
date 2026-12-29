import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { newSigningToken } from "@/lib/contracts";
import { problem } from "@/lib/errors";
import { sourcingAccess } from "@/lib/sourcing-access";
import { sendBidInvite } from "@/lib/sourcing-invites";
import { editSupplier } from "@/lib/supplier-change";

const schema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email("That email address isn't valid")).optional() });

/** Emails a supplier their bid link again, first correcting their address when `email` is given. The old link stops working. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; iid: string }> }) {
  const a = await sourcingAccess();
  if ("error" in a) return a.error;
  const { id, iid } = await ctx.params;
  const parsed = schema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const event = await prisma.sourcingEvent.findFirst({ where: { id, organizationId: a.org.id }, include: { invites: { where: { id: iid }, include: { supplier: true } } } });
  const invite = event?.invites[0];
  if (!event || !invite) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (event.status !== "OPEN") return NextResponse.json({ error: "Links are sent when the request is published, and only while bidding is open" }, { status: 422 });
  if (invite.status === "DECLINED") return NextResponse.json({ error: "They declined to bid" }, { status: 422 });

  const email = parsed.data.email ?? invite.email, changed = email.toLowerCase() !== invite.email.toLowerCase();
  const wrong = await supplierSideProblem(a.org.id, [email]);
  if (wrong) return NextResponse.json({ error: wrong }, { status: 422 });
  const fields: string[] = [];
  let current = { ...invite, email };
  if (changed) {
    // Whoever gets the link can read and replace the bid, so once there is one it stays with the address that sent it.
    const sentBid = "They've already sent a bid from this address, so it can't be changed";
    if (invite.status === "SUBMITTED") return NextResponse.json({ error: sentBid }, { status: 422 });
    if (await prisma.sourcingInvite.findFirst({ where: { eventId: id, email: { equals: email, mode: "insensitive" }, id: { not: iid } }, select: { id: true } })) return NextResponse.json({ error: "That address is already invited to this request" }, { status: 409 });
    // The link sent to the old address dies here, whether or not the next email goes out.
    const fresh = { email, tokenHash: newSigningToken().tokenHash, invitedAt: null, status: "INVITED" as const, viewedAt: null };
    const moved = await prisma.sourcingInvite.updateMany({ where: { id: iid, status: { in: ["INVITED", "VIEWED"] }, bid: { is: null }, tokenHash: invite.tokenHash }, data: fresh });
    if (moved.count === 0) return NextResponse.json({ error: "This invitation changed while you were working. Reload and try again" }, { status: 409 });
    current = { ...current, ...fresh };
    fields.push(`${invite.name}'s email changed from ${invite.email} to ${email}`);
    // A supplier who is still being onboarded was usually added with the same wrong address.
    const s = invite.supplier;
    if (s?.status === "PENDING_APPROVAL" && s.contactEmail?.toLowerCase() === invite.email.toLowerCase()) {
      const r = await editSupplier({ organizationId: a.org.id, actor: a.profile, supplier: s, body: { contactEmail: email }, mayEditBank: false });
      if (r.ok) fields.push("supplier record corrected too");
    }
  }
  const result = await sendBidInvite({ invite: current, event, orgName: a.org.name, origin: new URL(req.url).origin });
  await logAudit({
    organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SOURCING", entityId: id, entityLabel: `${event.eventNumber} ${event.title}`,
    details: { fields: [...fields, `bid link ${result.emailed ? "sent" : "could not be sent"} to ${email}`], inviteId: iid },
  });
  return NextResponse.json({ invite: result });
}
