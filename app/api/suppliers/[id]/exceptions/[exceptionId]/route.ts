import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";
import { orgAccess } from "@/lib/org-access";

const schema = z.object({ decision: z.enum(["APPROVE", "REJECT"]), expiryMonths: z.number().int().min(1).max(36).default(12) });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; exceptionId: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id, exceptionId } = await ctx.params;
  const existing = await prisma.riskException.findFirst({ where: { id: exceptionId, supplierId: id, organizationId: a.org.id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.status !== "PENDING") return NextResponse.json({ error: `Already ${existing.status.toLowerCase()}` }, { status: 409 });
  if (existing.requestedById === a.profile.id) return NextResponse.json({ error: "You can't decide your own exception request" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const approved = parsed.data.decision === "APPROVE";
  const claimed = await prisma.riskException.updateMany({
    where: { id: exceptionId, status: "PENDING" },
    data: { status: approved ? "APPROVED" : "REJECTED", approvedById: a.profile.id, approvedAt: new Date(), ...(approved && { expiresAt: new Date(Date.now() + parsed.data.expiryMonths * 30 * 86_400_000) }) },
  });
  if (claimed.count === 0) return NextResponse.json({ error: "This was just decided by someone else" }, { status: 409 });
  if (approved && existing.domain) await recomputeAndSaveSupplierRisk(id);
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: approved ? "APPROVED" : "REJECTED", entity: "SUPPLIER", entityId: id, entityLabel: existing.domain ?? "risk exception", details: { exception: exceptionId } });
  return NextResponse.json({ ok: true });
}
