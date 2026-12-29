import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { orgAccess } from "@/lib/org-access";
import { changeOrder } from "@/lib/order-change";

const text = z.string().trim().max(1000).optional();
const schema = z.object({
  paymentTerms: text, deliveryAddress: text, notes: text, expectedDelivery: z.string().date().nullable().optional(),
  lineItems: z.array(z.object({ id: z.string().min(1), quantity: z.number().positive().max(1e9), unitPrice: z.number().min(0).max(1e9) })).max(200).default([]),
});

/** A change order: amends an order the supplier already has and sends them the new version. A big increase waits for approval instead. See lib/order-change.ts. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the quantities, prices and dates, then try again" }, { status: 422 });
  const d = parsed.data;
  const r = await changeOrder({ organizationId: a.org.id, actor: a.profile, origin: req.nextUrl.origin, poId: (await ctx.params).id, revision: { ...d, expectedDelivery: d.expectedDelivery === undefined ? undefined : d.expectedDelivery ? new Date(d.expectedDelivery) : null } });
  return NextResponse.json(r.json, { status: r.status });
}
