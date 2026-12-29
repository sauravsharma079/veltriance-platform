import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { orgAccess } from "@/lib/org-access";
import { cancelOrder } from "@/lib/order-change";

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please say why it's being cancelled" }, { status: 422 });
  const r = await cancelOrder({ organizationId: a.org.id, actor: a.profile, poId: (await ctx.params).id, reason: parsed.data.reason });
  return NextResponse.json(r.json, { status: r.status });
}
