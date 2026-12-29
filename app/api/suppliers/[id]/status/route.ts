import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supplierAccess } from "@/lib/supplier-access";
import { moveSupplier } from "@/lib/supplier-change";

const schema = z.object({ to: z.enum(["ACTIVE", "PENDING_APPROVAL", "BLOCKED", "INACTIVE"]), reason: z.string().trim().max(500).optional() });

/** Approves, blocks, retires or reopens a supplier. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "manage", null);
  if ("error" in a) return a.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const r = await moveSupplier({ organizationId: a.org.id, actor: a.profile, supplierId: a.supplier.id, ...p.data });
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ supplier: r.supplier });
}
