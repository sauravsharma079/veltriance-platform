import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";

/** A supplier's documents. Adding one means uploading a file, at /documents/upload. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "insight");
  if ("error" in a) return a.error;
  await prisma.supplierDocument.updateMany({ where: { supplierId: a.supplier.id, expiryDate: { lt: new Date() }, status: { in: ["PENDING", "VERIFIED"] } }, data: { status: "EXPIRED" } });
  const documents = await prisma.supplierDocument.findMany({ where: { supplierId: a.supplier.id }, orderBy: { createdAt: "desc" }, omit: { fileUrl: true } });
  return NextResponse.json({ documents });
}
