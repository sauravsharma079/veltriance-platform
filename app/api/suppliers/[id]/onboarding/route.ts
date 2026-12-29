import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { logAudit } from "@/lib/audit";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";
import { saveOnboardingProfile } from "@/lib/onboarding";


export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const ctx = await supplierAccess(id, "work");
  if ("error" in ctx) return ctx.error;
  const profile = await prisma.supplierOnboardingProfile.findUnique({ where: { supplierId: id } });
  return NextResponse.json({ profile });
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const ctx = await supplierAccess(id, "work");
  if ("error" in ctx) return ctx.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  // Same validation, scoring and stage rules as the vendor's own portal, and only whitelisted fields are written.
  const saved = await saveOnboardingProfile(id, body as Record<string, unknown>);
  if (saved.ok === false) return NextResponse.json({ error: saved.error, validation: saved.validation }, { status: saved.status });
  await logAudit({ organizationId: ctx.org.id, userId: ctx.profile.id, userName: ctx.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: ctx.supplier.name, details: { fields: Object.keys(body).filter(k => k in saved.profile) } });
  const riskBreakdown = await recomputeAndSaveSupplierRisk(id);
  return NextResponse.json({ profile: saved.profile, completionScore: saved.completionScore, riskBreakdown, requirements: saved.requirements });
}
