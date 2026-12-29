import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { contractAccess } from "@/lib/contracts-access";
import { inviteSignatory, supplierSideProblem } from "@/lib/contract-invites";
import { newSigningToken } from "@/lib/contracts";
import { problem } from "@/lib/errors";

const schema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email("That email address isn't valid")).optional() });

/** Emails a signatory their link again, first correcting their address when `email` is given. The old link stops working. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; sid: string }> }) {
  const a = await contractAccess();
  if ("error" in a) return a.error;
  const { id, sid } = await ctx.params;
  const parsed = schema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const contract = await prisma.contract.findFirst({ where: { id, organizationId: a.org.id }, include: { signatories: { where: { id: sid } } } });
  const signatory = contract?.signatories[0];
  if (!contract || !signatory) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const purpose = contract.status === "PENDING_SIGNATURE" ? "sign" : contract.status === "NEGOTIATION" && signatory.party === "SUPPLIER" ? "negotiate" : null;
  if (!purpose) return NextResponse.json({ error: "Links are sent when the draft is shared or the contract is approved for signing" }, { status: 422 });
  if (signatory.status === "SIGNED") return NextResponse.json({ error: "They have already signed" }, { status: 422 });

  const email = parsed.data.email ?? signatory.email, changed = email !== signatory.email.toLowerCase();
  if (signatory.party === "SUPPLIER") {
    const wrong = await supplierSideProblem(a.org.id, [email]);
    if (wrong) return NextResponse.json({ error: wrong }, { status: 422 });
  }
  if (changed) {
    if (email === a.profile.email.toLowerCase()) return NextResponse.json({ error: "You can't have someone else's link sent to yourself. To sign in their place, take the contract back and add yourself as a signatory" }, { status: 422 });
    if (await prisma.contractSignatory.findFirst({ where: { contractId: id, email, id: { not: sid } }, select: { id: true } })) return NextResponse.json({ error: "That person is already on this contract" }, { status: 409 });
    // The link sent to the old address dies here, whether or not the next email goes out.
    const moved = await prisma.contractSignatory.updateMany({ where: { id: sid, status: "PENDING", tokenHash: signatory.tokenHash }, data: { email, tokenHash: newSigningToken().tokenHash, invitedAt: null } });
    if (moved.count === 0) return NextResponse.json({ error: "The contract changed while you were working. Reload and try again" }, { status: 409 });
  }
  const invite = await inviteSignatory({
    signatory: { ...signatory, email }, contract, orgName: a.org.name, origin: new URL(req.url).origin, purpose, viewerEmail: a.profile.email,
    ...(!changed && signatory.invitedAt && { previous: { tokenHash: signatory.tokenHash, invitedAt: signatory.invitedAt } }),
  });
  await logAudit({
    organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "CONTRACT", entityId: id, entityLabel: `${contract.contractNumber} ${contract.title}`,
    details: { fields: [...(changed ? [`${signatory.name}'s email changed from ${signatory.email} to ${email}`] : []), `link ${invite.emailed ? "sent" : "could not be sent"} to ${email}`], signatoryId: sid },
  });
  return NextResponse.json({ invite });
}
