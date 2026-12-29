import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { getCurrentOrganization } from "@/lib/tenant";
import { problem } from "@/lib/errors";

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const [profile, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!profile || !organization || profile.organizationId !== organization.id || profile.role !== "ADMIN") return null;
  return { profile, organization };
}

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  module: z.string().optional(),
  priority: z.number().int().optional(),
  active: z.boolean().optional(),
  minAmount: z.number().nonnegative().nullable().optional(),
  maxAmount: z.number().nonnegative().nullable().optional(),
  category: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  steps: z.array(z.object({
    sequence: z.number().int().positive(),
    stepType: z.enum(["MANAGER", "DIRECTOR", "PROCUREMENT", "FINANCE", "CUSTOM"]),
    stepLabel: z.string().nullable().optional(),
    assignedUserId: z.string().nullable().optional(),
    approverUserIds: z.array(z.string()).optional(),
    approverMode: z.enum(["ANY", "ALL"]).optional(),
  })).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

  const existing = await prisma.approvalRule.findUnique({ where: { id } });
  if (!existing || existing.organizationId !== ctx.organization.id)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await req.json();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });

  const { steps, ...ruleData } = parsed.data;
  const outside = await outsideWorkspace(ctx.organization.id, { users: (steps ?? []).flatMap(s => [s.assignedUserId, ...(s.approverUserIds ?? [])]) });
  if (outside) return NextResponse.json({ error: outside }, { status: 422 });

  const rule = await prisma.$transaction(async (tx) => {
    if (steps) {
      await tx.approvalRuleStep.deleteMany({ where: { ruleId: id } });
      await tx.approvalRuleStep.createMany({ data: steps.map(s => ({ ...s, ruleId: id })) });
    }
    return tx.approvalRule.update({ where: { id }, data: ruleData, include: { steps: true } });
  });

  await logAudit({ organizationId: ctx.organization.id, userId: ctx.profile.id, userName: ctx.profile.name, action: "UPDATED", entity: "APPROVAL_RULE", entityId: id, entityLabel: rule.name, details: { fields: Object.keys(parsed.data) } });
  return NextResponse.json({ rule });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

  const existing = await prisma.approvalRule.findUnique({ where: { id } });
  if (!existing || existing.organizationId !== ctx.organization.id)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.approvalRule.delete({ where: { id } });
  await logAudit({ organizationId: ctx.organization.id, userId: ctx.profile.id, userName: ctx.profile.name, action: "DELETED", entity: "APPROVAL_RULE", entityId: id, entityLabel: existing.name });
  return NextResponse.json({ deleted: true });
}
