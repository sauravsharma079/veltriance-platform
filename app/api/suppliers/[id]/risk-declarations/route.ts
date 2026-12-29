import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

const yesNo = z.boolean().optional();
const schema = z.object({ riskDeclarations: z.object({ hasInsurance: yesNo, hasBCP: yesNo, hasAntiBriberyPolicy: yesNo, hasLegalDisputes: yesNo }) });

// Self-declared risk answers (insurance, business continuity plan, anti-bribery policy, pending legal
// disputes), stored apart from the rest of the onboarding profile so saving them never clobbers other fields.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = await supplierAccess(id, "work");
  if ("error" in a) return a.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Each answer has to be yes or no" }, { status: 422 });
  const riskDeclarations = p.data.riskDeclarations;
  await prisma.supplierOnboardingProfile.upsert({ where: { supplierId: id }, create: { supplierId: id, riskDeclarations }, update: { riskDeclarations } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: a.supplier.name, details: { riskDeclarations } });
  return NextResponse.json({ breakdown: await recomputeAndSaveSupplierRisk(id) });
}
