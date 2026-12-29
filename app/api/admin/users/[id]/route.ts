import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { authIdFor } from "@/lib/user-status";

// AdminAgent's edit flow (and now the manual Users UI) has been sending
// addWorkspaceRoleId/removeWorkspaceRoleId, addContentGroupId/removeContentGroupId,
// and addCoaId/removeCoaId to this route since it was built — none of that was ever
// handled here, so it silently no-op'd (Prisma ignores unrecognized keys in `data`,
// so the update still "succeeded" with nothing actually changing).
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const existing = await prisma.user.findFirst({ where: { id, organizationId: admin.organizationId } });
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await req.json();

  if (body.addWorkspaceRoleId) {
    const role = await prisma.workspaceRole.findFirst({ where: { id: body.addWorkspaceRoleId, organizationId: admin.organizationId } });
    if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 });
    await prisma.workspaceRoleMember.upsert({
      where: { userId_roleId: { userId: id, roleId: body.addWorkspaceRoleId } },
      create: { userId: id, roleId: body.addWorkspaceRoleId },
      update: {},
    });
    return NextResponse.json({ success: true });
  }
  if (body.removeWorkspaceRoleId) {
    await prisma.workspaceRoleMember.deleteMany({ where: { userId: id, roleId: body.removeWorkspaceRoleId } });
    return NextResponse.json({ success: true });
  }
  if (body.addContentGroupId) {
    const group = await prisma.contentGroup.findFirst({ where: { id: body.addContentGroupId, organizationId: admin.organizationId } });
    if (!group) return NextResponse.json({ error: "Content group not found" }, { status: 404 });
    await prisma.contentGroupMember.upsert({
      where: { contentGroupId_userId: { contentGroupId: body.addContentGroupId, userId: id } },
      create: { contentGroupId: body.addContentGroupId, userId: id },
      update: {},
    });
    return NextResponse.json({ success: true });
  }
  if (body.removeContentGroupId) {
    await prisma.contentGroupMember.deleteMany({ where: { contentGroupId: body.removeContentGroupId, userId: id } });
    return NextResponse.json({ success: true });
  }
  if (body.addCoaId) {
    const coa = await prisma.chartOfAccount.findFirst({ where: { id: body.addCoaId, organizationId: admin.organizationId } });
    if (!coa) return NextResponse.json({ error: "Chart of accounts not found" }, { status: 404 });
    await prisma.userChartOfAccount.upsert({
      where: { userId_chartOfAccountId: { userId: id, chartOfAccountId: body.addCoaId } },
      create: { userId: id, chartOfAccountId: body.addCoaId },
      update: {},
    });
    return NextResponse.json({ success: true });
  }
  if (body.removeCoaId) {
    await prisma.userChartOfAccount.deleteMany({ where: { userId: id, chartOfAccountId: body.removeCoaId } });
    return NextResponse.json({ success: true });
  }

  if (body.role !== undefined && !["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"].includes(body.role)) return NextResponse.json({ error: "Unknown role" }, { status: 422 });
  if (id === admin.profile.id && (body.inviteStatus === "INACTIVE" || (body.role !== undefined && body.role !== "ADMIN")))
    return NextResponse.json({ error: "You can't deactivate yourself or remove your own Admin role. Ask another Admin to do it." }, { status: 422 });
  if (body.managerId) {
    const outside = body.managerId === id ? "Someone can't be their own manager" : await outsideWorkspace(admin.organizationId, { users: [body.managerId] });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
  }

  const user = await prisma.user.update({
    where: { id }, omit: { inviteToken: true, authId: true },
    data: {
      ...(body.inviteStatus !== undefined && { authId: authIdFor(body.inviteStatus, existing.authId) }),
      name: body.name,
      role: body.role,
      jobTitle: body.jobTitle,
      department: body.department,
      inviteStatus: body.inviteStatus,
      employeeId: body.employeeId,
      managerId: body.managerId === undefined ? undefined : body.managerId || null, // leaving it out keeps it
      businessUnit: body.businessUnit,
      costCenter: body.costCenter,
      addressLine1: body.addressLine1,
      addressLine2: body.addressLine2,
      city: body.city,
      state: body.state,
      postalCode: body.postalCode,
      country: body.country,
    },
  });
  // Who changed someone's access, and from what, is the first thing asked after an incident.
  const changed = Object.fromEntries((["role", "inviteStatus", "managerId"] as const).filter(k => user[k] !== existing[k]).map(k => [k, { from: existing[k], to: user[k] }]));
  await logAudit({ organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name, action: "UPDATED", entity: "USER", entityId: id, entityLabel: user.name, details: changed });
  return NextResponse.json({ user });
}

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const existing = await prisma.user.findFirst({ where: { id, organizationId: admin.organizationId } });
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (id === admin.profile.id) return NextResponse.json({ error: "You can't delete your own account." }, { status: 400 });
  try { await prisma.user.delete({ where: { id } }); }
  catch { return NextResponse.json({ error: `${existing.name} has requests or other records, so they can't be deleted. Set their status to Inactive instead: they lose access straight away.` }, { status: 409 }); }
  await logAudit({ organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name, action: "DELETED", entity: "USER", entityId: id, entityLabel: existing.name });
  return NextResponse.json({ success: true });
}
