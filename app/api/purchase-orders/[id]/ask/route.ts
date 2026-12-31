import { NextRequest, NextResponse } from "next/server";
import { askAboutHigherOrder } from "@/lib/award-approval";
import { failed } from "@/lib/api-error";
import { aboutSchema, askForOrder } from "@/lib/direct-order";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

/** Puts an unsent order up for approval. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
    if ("error" in a) return a.error;
    const id = (await ctx.params).id;
    // One with a request only gets here for costing more than that was approved for: there's nothing more to say about it.
    if (await prisma.purchaseOrder.count({ where: { id, organizationId: a.org.id, requisitionId: { not: null } } })) {
      const r = await askAboutHigherOrder({ organizationId: a.org.id, actor: a.profile, poId: id, origin: req.nextUrl.origin });
      return NextResponse.json(r.json, { status: r.status });
    }
    const parsed = aboutSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const profile = await prisma.user.findUniqueOrThrow({ where: { id: a.profile.id }, select: { id: true, name: true, role: true, managerId: true, department: true, businessUnit: true, costCenter: true } });
    const r = await askForOrder({ org: a.org, profile, poId: id, about: parsed.data, origin: req.nextUrl.origin });
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) { return failed("purchase-orders/[id]/ask POST", e, "Approval couldn't be asked for. Please try again"); }
}
