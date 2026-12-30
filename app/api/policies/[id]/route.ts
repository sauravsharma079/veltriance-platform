import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { RULE_TYPES, type RuleType } from "@/lib/policy";
import { POLICIES, policySentence, type PolicyParams } from "@/lib/policy-words";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "This policy no longer exists" }, { status: 404 });
const patch = z.object({ active: z.boolean().optional(), name: z.string().trim().max(120).optional(), params: z.unknown().optional() });

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params, parsed = patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const old = await prisma.policyRule.findFirst({ where: { id, organizationId: a.org.id } });
  if (!old) return gone();
  const { active, name, params } = parsed.data, type = old.type as RuleType, data: Prisma.PolicyRuleUpdateInput = {}, details: Record<string, unknown> = {};
  if (active !== undefined && active !== old.active) { data.active = active; details.active = { from: old.active, to: active }; }
  if (name !== undefined) { const next = name || POLICIES[type].title; if (next !== old.name) { data.name = next; details.name = { from: old.name, to: next }; } }
  if (params !== undefined) {
    const p = RULE_TYPES[type].safeParse(params);
    if (!p.success) return NextResponse.json({ error: problem(p.error) }, { status: 422 });
    if (type !== "CATEGORY_STEP" && !("currency" in p.data && p.data.currency)) return NextResponse.json({ error: "Choose a currency" }, { status: 422 });
    const from = policySentence(type, old.params as PolicyParams), to = policySentence(type, p.data as PolicyParams);
    data.params = p.data; if (from !== to) details.rule = { from, to };
  }
  await prisma.policyRule.update({ where: { id }, data });
  if (Object.keys(details).length) await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "POLICY", entityId: id, entityLabel: name || old.name, details });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params, old = await prisma.policyRule.findFirst({ where: { id, organizationId: a.org.id }, select: { name: true } });
  if (!old || (await prisma.policyRule.deleteMany({ where: { id, organizationId: a.org.id } })).count === 0) return gone();
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "POLICY", entityId: id, entityLabel: old.name });
  return NextResponse.json({ ok: true });
}
