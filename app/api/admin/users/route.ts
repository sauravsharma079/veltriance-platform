import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { errorDetail, errorMessage, problem } from "@/lib/errors";
import { seatGuard } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";
import { newPersonSchema } from "@/lib/person-schema";
import { prisma } from "@/lib/prisma";
import { emailTaken, sendUserInvite, type InviteOutcome } from "@/lib/user-invite";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { workspaceCurrency } from "@/lib/intake/assist";

/** Adds someone and invites them. If the email can't be sent they're still added, and the answer says so. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, seatBlocked = await seatGuard(organizationId);
    if (seatBlocked) return seatBlocked;
    const parsed = newPersonSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data, outside = await outsideWorkspace(organizationId, { users: [d.managerId] });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    if (await emailTaken(d.email)) return NextResponse.json({ error: "That email address already belongs to an Ocriwa account" }, { status: 409 });
    const user = await prisma.user.create({ omit: { inviteToken: true, authId: true }, data: { ...d, name: d.name, email: d.email, organizationId, currency: await workspaceCurrency(organizationId), inviteStatus: "PENDING" } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "USER", entityId: user.id, entityLabel: user.name, details: { role: user.role } });

    let invite: InviteOutcome | null = null, inviteError: string | null = null;
    try { invite = await sendUserInvite({ user, organization: a.org, origin: req.nextUrl.origin, invitedBy: a.profile.name }); }
    catch (e) { console.error("[invite]", errorDetail(e)); inviteError = errorMessage(e, "something went wrong on our side"); }
    return NextResponse.json({ user, invite, inviteError }, { status: 201 });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return NextResponse.json({ error: "Someone else already has that employee ID" }, { status: 409 });
    return failed("admin/users POST", e);
  }
}
