import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { groupSchema } from "@/lib/group-schema";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { groupUsedBy } from "@/lib/settings-checks";
import { outsideWorkspace } from "@/lib/workspace-refs";

type P = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "That group no longer exists" }, { status: 404 });

/** Changes the group. New requests go to whoever is in it then. Those already waiting keep the people they have. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, group = await prisma.approvalGroup.findFirst({ where: { id: (await params).id, organizationId }, include: { members: { select: { userId: true } } } });
    if (!group) return gone();
    const parsed = groupSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { userIds, ...data } = parsed.data, outside = await outsideWorkspace(organizationId, { users: userIds });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    if (await prisma.approvalGroup.findFirst({ where: { organizationId, id: { not: group.id }, name: { equals: data.name, mode: "insensitive" } }, select: { id: true } })) return NextResponse.json({ error: `There's already a group called "${data.name}"` }, { status: 409 });
    await prisma.$transaction([
      prisma.approvalGroupMember.deleteMany({ where: { groupId: group.id, userId: { notIn: userIds } } }),
      prisma.approvalGroupMember.createMany({ data: userIds.map(userId => ({ groupId: group.id, userId })), skipDuplicates: true }),
      prisma.approvalGroup.update({ where: { id: group.id }, data }),
    ]);
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "APPROVAL_GROUP", entityId: group.id, entityLabel: data.name, details: { ...(data.name !== group.name && { name: { from: group.name, to: data.name } }), ...(userIds.length !== group.members.length && { people: { from: group.members.length, to: userIds.length } }) } });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/approval-groups/[id] PATCH", e); }
}

export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, group = await prisma.approvalGroup.findFirst({ where: { id: (await params).id, organizationId }, select: { id: true, name: true } });
    if (!group) return gone();
    const user = await groupUsedBy(organizationId, group.id);
    if (user) return NextResponse.json({ error: `"${group.name}" can't be deleted while ${user} sends approvals to it. Change that first` }, { status: 409 });
    await prisma.approvalGroup.delete({ where: { id: group.id } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "APPROVAL_GROUP", entityId: group.id, entityLabel: group.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/approval-groups/[id] DELETE", e); }
}
