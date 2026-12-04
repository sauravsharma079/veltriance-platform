import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { orgAccess } from "@/lib/org-access";
import { sendEmail } from "@/lib/email";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const exceptions = await prisma.riskException.findMany({ where: { supplierId: id }, orderBy: { createdAt: "desc" }, include: { requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } } });
  return NextResponse.json({ exceptions });
}

const createSchema = z.object({ domain: z.string().trim().max(80).nullable().optional(), justification: z.string().trim().min(10).max(2000) });

/** Asks to accept a risk the framework would otherwise flag or block. Always time-bound, never a silent override. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true, name: true } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 422 });
  const exception = await prisma.riskException.create({ data: { organizationId: a.org.id, supplierId: id, domain: parsed.data.domain || null, justification: parsed.data.justification, requestedById: a.profile.id } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "SUPPLIER", entityId: id, entityLabel: supplier.name, details: { exception: exception.id } });
  const approvers = await prisma.user.findMany({ where: { organizationId: a.org.id, role: { in: ["PROCUREMENT", "ADMIN"] }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { email: true, name: true }, take: 5 });
  await Promise.all(approvers.map(u => sendEmail({ to: u.email, subject: `Risk exception requested — ${supplier.name}`, text: `Hello ${u.name},\n\n${a.profile.name} requested a risk exception for ${supplier.name}${parsed.data.domain ? ` (${parsed.data.domain})` : ""}:\n\n${parsed.data.justification}\n\nReview it from the supplier's page.\n\n${a.org.name}` }).catch(() => {})));
  return NextResponse.json({ exception }, { status: 201 });
}
