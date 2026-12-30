import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { handOverApprovals, tellNewApprovers } from "@/lib/leaver";
import { seatGuard } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";
import { personSchema } from "@/lib/person-schema";
import { prisma } from "@/lib/prisma";
import { authIdFor } from "@/lib/user-status";
import { outsideWorkspace } from "@/lib/workspace-refs";

type P = { params: Promise<{ id: string }> };
const schema = personSchema.partial().extend({ active: z.boolean().optional() });
const LOGGED = ["name", "role", "managerId", "department", "costCenter", "employeeId"] as const;

/** Changes someone's details, or gives and takes away their access. What isn't sent stays as it was. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const { id } = await params, organizationId = a.org.id;
    const existing = await prisma.user.findFirst({ where: { id, organizationId } });
    if (!existing) return NextResponse.json({ error: "That person is no longer here" }, { status: 404 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { active, ...d } = parsed.data, wasOff = existing.inviteStatus === "INACTIVE";
    if (id === a.profile.id && (active === false || (d.role && d.role !== "ADMIN"))) return NextResponse.json({ error: "You can't switch yourself off or stop being an Admin. Ask another Admin to do it" }, { status: 422 });
    if (d.managerId) {
      const outside = d.managerId === id ? "Someone can't be their own manager" : await outsideWorkspace(organizationId, { users: [d.managerId] });
      if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    }
    if (active === true && wasOff) { const full = await seatGuard(organizationId); if (full) return full; }

    // Someone who never accepted their invitation goes back to being invited: only accepting it gives them a sign-in.
    const status = active === undefined || active === !wasOff ? undefined : active ? (authIdFor("ACTIVE", existing.authId)?.startsWith("pending_") ?? true ? "PENDING" : "ACTIVE") : "INACTIVE";
    const user = await prisma.user.update({ where: { id }, omit: { inviteToken: true, authId: true }, data: { ...d, ...(status && { inviteStatus: status, authId: authIdFor(status, existing.authId) }) } });
    const waiting = status === "INACTIVE" ? await handOverApprovals({ organizationId, leaver: existing, admin: a.profile }) : [];
    if (waiting.length) after(() => tellNewApprovers(waiting, req.nextUrl.origin));

    // Who changed someone's access, and from what, is the first thing asked after an incident.
    const changed: Record<string, unknown> = Object.fromEntries(LOGGED.filter(k => user[k] !== existing[k]).map(k => [k, { from: existing[k], to: user[k] }]));
    if (status) changed.access = { from: wasOff ? "off" : "on", to: status === "INACTIVE" ? "off" : "on" };
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "USER", entityId: id, entityLabel: user.name, details: { ...changed, ...(waiting.length && { approvalsPassedOn: waiting.length }) } });
    return NextResponse.json({ user, passedOn: waiting.length });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return NextResponse.json({ error: "Someone else already has that employee ID" }, { status: 409 });
    return failed("admin/users/[id] PATCH", e);
  }
}

/** Only for someone added by mistake. Anyone with a history is switched off instead, so the history keeps their name. */
export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const { id } = await params;
    const existing = await prisma.user.findFirst({ where: { id, organizationId: a.org.id }, select: { name: true, _count: { select: { approvalSteps: true } } } });
    if (!existing) return NextResponse.json({ error: "That person is no longer here" }, { status: 404 });
    if (id === a.profile.id) return NextResponse.json({ error: "You can't delete your own account" }, { status: 422 });
    const kept = NextResponse.json({ error: `${existing.name} has requests, approvals or other records, so they can't be deleted. Switch off their access instead. It stops straight away` }, { status: 409 });
    if (existing._count.approvalSteps > 0) return kept;
    try { await prisma.user.delete({ where: { id } }); }
    // PostgreSQL 18 reports this as 23001, which Prisma doesn't have a code of its own for yet.
    catch (e) { if ((e as { code?: string })?.code === "P2003" || /"23001"/.test(String((e as Error)?.message))) return kept; throw e; }
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "USER", entityId: id, entityLabel: existing.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/users/[id] DELETE", e); }
}
