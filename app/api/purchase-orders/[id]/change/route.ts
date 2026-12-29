import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { orgAccess } from "@/lib/org-access";
import { decideChange } from "@/lib/order-change";

const schema = z.object({ decision: z.enum(["APPROVE", "REJECT", "WITHDRAW"]), comment: z.string().trim().max(1000).optional() });

/** Decides (or withdraws) a change that's waiting for approval. Who may do so is checked in decideChange. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["APPROVER", "PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const r = await decideChange({ organizationId: a.org.id, actor: a.profile, poId: (await ctx.params).id, ...parsed.data });
  return NextResponse.json(r.json, { status: r.status });
}
