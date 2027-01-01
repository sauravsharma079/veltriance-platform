import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { refsOf, ruleSchema, stepRows } from "@/lib/approval-rule-schema";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";

/** Adds a rule after the ones already there. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = ruleSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { steps, ...data } = parsed.data, organizationId = a.org.id;
    const outside = await outsideWorkspace(organizationId, refsOf(parsed.data));
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    const last = await prisma.approvalRule.aggregate({ where: { organizationId }, _max: { priority: true } });
    const rule = await prisma.approvalRule.create({ data: { ...data, organizationId, module: "REQUISITION", priority: (last._max.priority ?? 0) + 1, steps: { create: stepRows(steps) } }, include: { steps: true } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "APPROVAL_RULE", entityId: rule.id, entityLabel: rule.name, details: { kind: rule.kind } });
    return NextResponse.json({ rule }, { status: 201 });
  } catch (e) { return failed("admin/approval-rules POST", e); }
}

/** Puts the rules in a new order. The first one that fits a request is the one used, so the order matters. */
export async function PUT(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = z.object({ order: z.array(z.string()).max(500) }).safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { order } = parsed.data, organizationId = a.org.id;
    const all = await prisma.approvalRule.findMany({ where: { organizationId }, select: { id: true } });
    if (new Set(order).size !== order.length || order.length !== all.length || all.some(r => !order.includes(r.id))) return NextResponse.json({ error: "The rules have changed since you opened this page. Reload it and try again" }, { status: 409 });
    await prisma.$transaction(order.map((id, i) => prisma.approvalRule.update({ where: { id }, data: { priority: i + 1 } })));
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "APPROVAL_RULE", entityLabel: "the order of the rules" });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/approval-rules PUT", e); }
}
