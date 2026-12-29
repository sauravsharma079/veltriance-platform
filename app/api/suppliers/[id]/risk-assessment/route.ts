import { NextRequest, NextResponse } from "next/server";
import { supplierAccess } from "@/lib/supplier-access";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "insight");
  return "error" in a ? a.error : NextResponse.json({ breakdown: a.supplier.riskBreakdown ?? null });
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "work");
  return "error" in a ? a.error : NextResponse.json({ breakdown: await recomputeAndSaveSupplierRisk(a.supplier.id) });
}
