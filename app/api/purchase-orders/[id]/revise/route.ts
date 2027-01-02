import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { problem } from "@/lib/errors";
import { ALL } from "@/lib/nav";
import { orgAccess } from "@/lib/org-access";
import { changeOrder } from "@/lib/order-change";

const text = z.string().trim().max(1000).optional();
const schema = z.object({
  reason: z.string("Say why it's changing").trim().min(3, "Say why it's changing").max(500),
  paymentTerms: text, deliveryAddress: text, notes: text, expectedDelivery: z.string().date().nullable().optional(),
  lineItems: z.array(z.object({ id: z.string().min(1), quantity: z.number().positive().max(1e9), unitPrice: z.number().min(0).max(1e9) })).max(200).default([]),
});

/** A change order: amends an order the supplier already has and sends them the new version, or waits for approval first. Who may ask, and when it waits, is settled in lib/order-change.ts. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ALL, module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.some(i => i.path[0] === "reason") ? problem(parsed.error) : "Check the quantities, prices and dates, then try again" }, { status: 422 });
  const { reason, ...d } = parsed.data;
  const r = await changeOrder({ organizationId: a.org.id, actor: a.profile, origin: req.nextUrl.origin, poId: (await ctx.params).id, reason, revision: { ...d, expectedDelivery: d.expectedDelivery === undefined ? undefined : d.expectedDelivery ? new Date(d.expectedDelivery) : null } });
  return NextResponse.json(r.json, { status: r.status });
}
