import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { openSupplierDocument } from "@/lib/supabase/storage";

/** Opens a document for someone allowed to see it, on a link that stops working a minute later. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await ctx.params;
  const a = await supplierAccess(id, "insight");
  if ("error" in a) return a.error;
  const doc = await prisma.supplierDocument.findFirst({ where: { id: docId, supplierId: id }, select: { fileUrl: true } });
  const url = doc && await openSupplierDocument(doc.fileUrl, `${a.org.id}/${id}/`);
  return url ? NextResponse.redirect(url) : NextResponse.json({ error: "This file isn't available" }, { status: 404 });
}
