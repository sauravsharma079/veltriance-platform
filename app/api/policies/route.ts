import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { RULE_TYPES, type RuleType } from "@/lib/policy";
import { POLICIES, policySentence, type PolicyParams } from "@/lib/policy-words";
import { prisma } from "@/lib/prisma";

const schema = z.object({ type: z.enum(Object.keys(RULE_TYPES) as [RuleType, ...RuleType[]]), name: z.string().trim().max(120).default(""), params: z.unknown(), /** Saved switched off, which is how the usual contract step for large services is switched off. */ active: z.boolean().default(true) });

export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const { type } = parsed.data, p = RULE_TYPES[type].safeParse(parsed.data.params);
  if (!p.success) return NextResponse.json({ error: problem(p.error) }, { status: 422 });
  if (type !== "CATEGORY_STEP" && !("currency" in p.data && p.data.currency)) return NextResponse.json({ error: "Choose a currency" }, { status: 422 });
  const rule = await prisma.policyRule.create({ data: { organizationId: a.org.id, type, name: parsed.data.name || POLICIES[type].title, params: p.data, active: parsed.data.active } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "POLICY", entityId: rule.id, entityLabel: rule.name, details: { says: policySentence(type, p.data as PolicyParams), ...(!parsed.data.active && { active: false }) } });
  return NextResponse.json({ rule }, { status: 201 });
}
