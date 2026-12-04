import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { orgAccess } from "@/lib/org-access";
import { DOMAIN_WEIGHTS } from "@/lib/supplier-risk";

const DOMAINS = [...Object.keys(DOMAIN_WEIGHTS), "General"];

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const findings = await prisma.riskFinding.findMany({ where: { supplierId: id }, orderBy: [{ status: "asc" }, { dueDate: "asc" }], include: { owner: { select: { name: true } }, createdBy: { select: { name: true } } } });
  return NextResponse.json({ findings });
}

const createSchema = z.object({
  domain: z.enum(DOMAINS as [string, ...string[]]),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  description: z.string().trim().min(5).max(2000),
  ownerId: z.string().min(1).nullable().optional(),
  dueDate: z.string().date().nullable().optional(),
});

/** Opens a finding against a risk domain — the "something's wrong, here's who owns fixing it and by when" record. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true, name: true } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 422 });
  const d = parsed.data;
  if (d.ownerId) {
    const owner = await prisma.user.findFirst({ where: { id: d.ownerId, organizationId: a.org.id }, select: { id: true } });
    if (!owner) return NextResponse.json({ error: "Owner not found in this organisation" }, { status: 422 });
  }
  const finding = await prisma.riskFinding.create({
    data: { organizationId: a.org.id, supplierId: id, domain: d.domain, severity: d.severity, description: d.description, ownerId: d.ownerId ?? null, dueDate: d.dueDate ? new Date(d.dueDate) : null, createdById: a.profile.id },
  });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "SUPPLIER", entityId: id, entityLabel: supplier.name, details: { finding: finding.id, domain: d.domain, severity: d.severity } });
  return NextResponse.json({ finding }, { status: 201 });
}
