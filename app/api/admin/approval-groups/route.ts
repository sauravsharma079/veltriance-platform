import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { groupSchema } from "@/lib/group-schema";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";

/** Adds a group of people who can be named together in rules and as reviewers of a code. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = groupSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { userIds, ...data } = parsed.data, organizationId = a.org.id, outside = await outsideWorkspace(organizationId, { users: userIds });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    if (await prisma.approvalGroup.findFirst({ where: { organizationId, name: { equals: data.name, mode: "insensitive" } }, select: { id: true } })) return NextResponse.json({ error: `There's already a group called "${data.name}"` }, { status: 409 });
    const group = await prisma.approvalGroup.create({ data: { ...data, organizationId, members: { create: userIds.map(userId => ({ userId })) } } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "APPROVAL_GROUP", entityId: group.id, entityLabel: group.name, details: { people: userIds.length } });
    return NextResponse.json({ group }, { status: 201 });
  } catch (e) { return failed("admin/approval-groups POST", e); }
}
