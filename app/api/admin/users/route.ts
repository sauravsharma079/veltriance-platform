import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { seatGuard } from "@/lib/licensing";
import { getCurrentOrganization } from "@/lib/tenant";
import { requireAdmin } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { errorMessage, errorDetail } from "@/lib/errors";
import { z } from "zod";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { emailTaken, sendUserInvite, type InviteOutcome } from "@/lib/user-invite";
import { failed } from "@/lib/api-error";

// The invitation token and sign-in id are credentials, not profile details.
const HIDE = { inviteToken: true, authId: true } as const;

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
  const users = await prisma.user.findMany({
    where: { organizationId: admin.organizationId }, orderBy: { name: "asc" }, omit: HIDE,
    include: {
      manager: { select: { id: true, name: true } },
      userRoles: { include: { role: { select: { id: true, name: true } } } },
      contentGroupMembers: { include: { contentGroup: { select: { id: true, name: true } } } },
      chartOfAccountAccess: { include: { chartOfAccount: { select: { id: true, code: true } } } },
    },
  });
  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const seatBlocked = await seatGuard(admin.organizationId);
    if (seatBlocked) return seatBlocked;
    const body = await req.json();
    const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
    const workspaceRoleIds = ids(body.workspaceRoleIds), contentGroupIds = ids(body.contentGroupIds), chartOfAccountIds = ids(body.chartOfAccountIds);
    const email = z.string().trim().toLowerCase().email().safeParse(body.email);
    if (!email.success || typeof body.name !== "string" || !body.name.trim()) return NextResponse.json({ error: "A name and a valid email address are required" }, { status: 422 });
    const outside = await outsideWorkspace(admin.organizationId, { users: [body.managerId], roles: workspaceRoleIds, groups: contentGroupIds, charts: chartOfAccountIds });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    if (await emailTaken(email.data)) return NextResponse.json({ error: "That email address already belongs to a Veltriance account" }, { status: 409 });
    const user = await prisma.user.create({
      omit: HIDE,
      data: {
        organizationId: admin.organizationId,
        email: email.data, name: body.name.trim(),
        role: body.role || 'REQUESTOR',
        jobTitle: body.jobTitle || null,
        department: body.department || null,
        employeeId: body.employeeId || null,
        managerId: body.managerId || null,
        businessUnit: body.businessUnit || null,
        costCenter: body.costCenter || null,
        addressLine1: body.addressLine1 || null,
        addressLine2: body.addressLine2 || null,
        city: body.city || null,
        state: body.state || null,
        postalCode: body.postalCode || null,
        country: body.country || null,
        currency: body.currency || 'INR', inviteStatus: 'PENDING',
      },
    });

    // AdminAgent's bot flow has always sent these three arrays here (resolved from
    // typed names to IDs client-side) expecting them to be applied at creation —
    // this route never read them, so bot-created users never actually got their
    // roles/groups/COA access despite the bot reporting success.
    await Promise.all([
      ...workspaceRoleIds.map(roleId => prisma.workspaceRoleMember.upsert({
        where: { userId_roleId: { userId: user.id, roleId } }, create: { userId: user.id, roleId }, update: {},
      })),
      ...contentGroupIds.map(contentGroupId => prisma.contentGroupMember.upsert({
        where: { contentGroupId_userId: { contentGroupId, userId: user.id } }, create: { contentGroupId, userId: user.id }, update: {},
      })),
      ...chartOfAccountIds.map(chartOfAccountId => prisma.userChartOfAccount.upsert({
        where: { userId_chartOfAccountId: { userId: user.id, chartOfAccountId } }, create: { userId: user.id, chartOfAccountId }, update: {},
      })),
    ]);

    await logAudit({
      organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name,
      action: "CREATED", entity: "USER", entityId: user.id, entityLabel: user.name,
      details: { role: user.role },
    });

    // Creating a user is not the same as inviting them. The bot and the form both ask for
    // an invite (sendInvite defaults to true) but this route used to ignore it entirely, so
    // nobody was ever emailed while the UI said "invite sent".
    let invite: InviteOutcome | null = null;
    let inviteError: string | null = null;
    if (body.sendInvite !== false) {
      try {
        const org = await prisma.organization.findUniqueOrThrow({ where: { id: admin.organizationId }, select: { slug: true, name: true } });
        invite = await sendUserInvite({ user, organization: org, origin: req.nextUrl.origin, invitedBy: admin.profile.name });
      } catch (e) { console.error("[invite]", errorDetail(e)); inviteError = errorMessage(e, "something went wrong on our side"); }
    }
    return NextResponse.json({ user, invite, inviteError }, { status: 201 });
  } catch (e) {
    if (e?.code === "P2002") return NextResponse.json({ error: "A user with this employee ID already exists" }, { status: 409 });
    return failed("admin/users POST", e);
  }
}
