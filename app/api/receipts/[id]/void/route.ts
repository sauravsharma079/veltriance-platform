import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { ALL } from "@/lib/nav";
import { orgAccess } from "@/lib/org-access";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { voidReceipt } from "@/lib/receiving";

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

/** Takes back a receipt recorded by mistake. Who may do so is checked in voidReceipt. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const a = await orgAccess({ roles: ALL, module: "INTAKE_TO_PO" });
    if ("error" in a) return a.error;
    const { id } = await ctx.params, parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Please say why it's being voided" }, { status: 422 });
    // Someone who can't see the order isn't told that its receipt exists.
    if (!(await prisma.goodsReceipt.count({ where: { id, organizationId: a.org.id, purchaseOrder: orderScopeFor(a.profile) } }))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const r = await voidReceipt({ organizationId: a.org.id, actor: a.profile, receiptId: id, reason: parsed.data.reason });
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) { return failed("receipts/[id]/void POST", e, "The receipt couldn't be voided. Please try again"); }
}
