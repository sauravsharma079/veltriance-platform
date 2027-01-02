import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ALL } from "@/lib/nav";
import { orgAccess } from "@/lib/org-access";
import { cancelOrder } from "@/lib/order-change";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { mayReceive } from "@/lib/receiving";

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

/** For Procurement, Admins, whoever created the order and whoever it was ordered for. The supplier is told in the same step. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ALL, module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please say why it's being cancelled" }, { status: 422 });
  const { id } = await ctx.params, po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: a.org.id, ...orderScopeFor(a.profile) }, select: { createdById: true, requisitionId: true } });
  if (!po) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await mayReceive(a.profile, po))) return NextResponse.json({ error: "Only Procurement, an Admin, or whoever created this order or asked for it can cancel it" }, { status: 403 });
  const r = await cancelOrder({ organizationId: a.org.id, actor: a.profile, poId: id, reason: parsed.data.reason });
  return NextResponse.json(r.json, { status: r.status });
}
