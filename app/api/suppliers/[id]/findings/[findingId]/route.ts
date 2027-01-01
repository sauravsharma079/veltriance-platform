import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { logAudit } from "@/lib/audit";
import { orgAccess } from "@/lib/org-access";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";
import { problem } from "@/lib/errors";

const schema = z.object({
  status: z.enum(["OPEN", "MITIGATING", "CLOSED"]).optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  plan: z.string().trim().max(2000).optional(),
  evidenceNote: z.string().trim().max(2000).optional(),
  ownerId: z.string().min(1).nullable().optional(),
  dueDate: z.string().date().nullable().optional(),
}).refine(d => d.status !== "CLOSED" || !!d.evidenceNote, { message: "Closing a finding needs an evidence note", path: ["evidenceNote"] });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; findingId: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id, findingId } = await ctx.params;
  const existing = await prisma.riskFinding.findFirst({ where: { id: findingId, supplierId: id, organizationId: a.org.id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data;
  const outside = await outsideWorkspace(a.org.id, { users: [d.ownerId] });
  if (outside) return NextResponse.json({ error: outside }, { status: 422 });
  const finding = await prisma.riskFinding.update({
    where: { id: findingId },
    data: { ...(d.status && { status: d.status, ...(d.status === "CLOSED" && { closedAt: new Date() }) }), ...(d.severity && { severity: d.severity }), ...(d.plan !== undefined && { plan: d.plan || null }), ...(d.status && d.status !== "CLOSED" && { closedAt: null }), ...(d.evidenceNote !== undefined && { evidenceNote: d.evidenceNote }), ...(d.ownerId !== undefined && { ownerId: d.ownerId }), ...(d.dueDate !== undefined && { dueDate: d.dueDate ? new Date(d.dueDate) : null }) },
  });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: existing.domain, details: { finding: findingId, fields: Object.keys(d) } });
  // A problem counts towards the rating while it's open.
  if ((d.status && d.status !== existing.status) || d.severity) await recomputeAndSaveSupplierRisk(id);
  return NextResponse.json({ finding });
}
