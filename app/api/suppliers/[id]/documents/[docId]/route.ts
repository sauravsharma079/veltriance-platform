import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

type Ctx = { params: Promise<{ id: string; docId: string }> };
const schema = z.object({ status: z.enum(["VERIFIED", "REJECTED"]), reason: z.string().trim().max(500).optional() });

/** Accepts or rejects a document. A rejected one goes back to the supplier with the reason. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id, docId } = await ctx.params;
  const a = await supplierAccess(id, "manage");
  if ("error" in a) return a.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const { status, reason } = p.data;
  const doc = await prisma.supplierDocument.findFirst({ where: { id: docId, supplierId: id } });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (status === "REJECTED" && (reason ?? "").length < 3) return NextResponse.json({ error: "Please say what's wrong with it, so they can fix it" }, { status: 422 });
  if (status === "VERIFIED" && !/^https?:/.test(doc.fileUrl)) return NextResponse.json({ error: "There's no file behind this entry, so there's nothing to accept. Upload the document instead" }, { status: 422 });
  if (status === "VERIFIED" && (doc.status === "EXPIRED" || (doc.expiryDate && doc.expiryDate < new Date()))) return NextResponse.json({ error: "This document has expired. Ask for a current one" }, { status: 422 });
  const claimed = await prisma.supplierDocument.updateMany({ where: { id: docId, status: status === "VERIFIED" ? "PENDING" : { in: ["PENDING", "VERIFIED"] } }, data: { status, rejectedNote: status === "REJECTED" ? reason : null, verifiedAt: status === "VERIFIED" ? new Date() : null } });
  if (claimed.count === 0) return NextResponse.json({ error: "This document has already been checked" }, { status: 409 });
  // Still onboarding: it's their turn again, so they can be asked for a new copy and the agent can chase it.
  if (status === "REJECTED") await prisma.supplier.updateMany({ where: { id, status: "PENDING_APPROVAL" }, data: { portalSubmittedAt: null, onboardingStage: "VALIDATION" } });
  await Promise.all([logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: status === "VERIFIED" ? "APPROVED" : "REJECTED", entity: "SUPPLIER", entityId: id, entityLabel: `${doc.name} for ${a.supplier.name}`, details: { document: docId, type: doc.type, ...(reason && { reason }) } }), recomputeAndSaveSupplierRisk(id)]);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id, docId } = await ctx.params;
  const a = await supplierAccess(id, "manage");
  if ("error" in a) return a.error;
  const doc = await prisma.supplierDocument.findFirst({ where: { id: docId, supplierId: id }, select: { name: true, type: true, status: true } });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await prisma.supplierDocument.delete({ where: { id: docId } });
  await Promise.all([logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "SUPPLIER", entityId: id, entityLabel: `${doc.name} for ${a.supplier.name}`, details: { document: docId, type: doc.type, status: doc.status } }), recomputeAndSaveSupplierRisk(id)]);
  return NextResponse.json({ ok: true });
}
