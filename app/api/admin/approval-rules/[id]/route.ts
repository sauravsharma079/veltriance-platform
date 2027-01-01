import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { refsOf, ruleSchema, stepRows } from "@/lib/approval-rule-schema";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";

type P = { params: Promise<{ id: string }> };
const own = async (params: P["params"], organizationId: string) => prisma.approvalRule.findFirst({ where: { id: (await params).id, organizationId }, select: { id: true, name: true, kind: true, _count: { select: { steps: true } } } });

/** Replaces the whole rule, or with only `active` switches it on or off. Requests already waiting keep the approvers they have. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const existing = await own(params, a.org.id);
    if (!existing) return NextResponse.json({ error: "That rule no longer exists" }, { status: 404 });
    const body = await req.json().catch(() => null), toggle = z.strictObject({ active: z.boolean() }).safeParse(body);
    const log = (name: string, details: Record<string, unknown>) => logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "APPROVAL_RULE", entityId: existing.id, entityLabel: name, details });
    if (toggle.success) {
      if (toggle.data.active && existing.kind === "APPROVAL" && existing._count.steps === 0) return NextResponse.json({ error: "This rule has no approval steps. Add one first" }, { status: 422 });
      await prisma.approvalRule.update({ where: { id: existing.id }, data: toggle.data });
      await log(existing.name, { active: { from: !toggle.data.active, to: toggle.data.active } });
      return NextResponse.json({ ok: true });
    }
    const parsed = ruleSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { steps, ...data } = parsed.data;
    const outside = await outsideWorkspace(a.org.id, refsOf(parsed.data));
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    const [, rule] = await prisma.$transaction([
      prisma.approvalRuleStep.deleteMany({ where: { ruleId: existing.id } }),
      prisma.approvalRule.update({ where: { id: existing.id }, data: { ...data, module: "REQUISITION", steps: { create: stepRows(steps) } }, include: { steps: true } }),
    ]);
    await log(rule.name, { ...(rule.name !== existing.name && { name: { from: existing.name, to: rule.name } }) });
    return NextResponse.json({ rule });
  } catch (e) { return failed("admin/approval-rules/[id] PATCH", e); }
}

export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const existing = await own(params, a.org.id);
    if (!existing) return NextResponse.json({ error: "That rule no longer exists" }, { status: 404 });
    await prisma.approvalRule.delete({ where: { id: existing.id } });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "APPROVAL_RULE", entityId: existing.id, entityLabel: existing.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/approval-rules/[id] DELETE", e); }
}
