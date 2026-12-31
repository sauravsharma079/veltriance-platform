import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { problem } from "@/lib/errors";
import { priceOrder } from "@/lib/order-price";
import { orgAccess } from "@/lib/org-access";

const schema = z.object({ prices: z.array(z.object({ id: z.string().min(1), unitPrice: z.number().positive("Enter a price above zero").max(9_999_999_999, "That price is too high") })).min(1, "Enter a price").max(200) });

/** Adds the prices an unsent order is missing. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
    if ("error" in a) return a.error;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const r = await priceOrder({ organizationId: a.org.id, actor: a.profile, poId: (await ctx.params).id, prices: parsed.data.prices, origin: req.nextUrl.origin });
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) { return failed("purchase-orders/[id]/prices POST", e, "The prices couldn't be saved. Please try again"); }
}
