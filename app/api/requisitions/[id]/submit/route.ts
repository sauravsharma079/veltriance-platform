import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { moduleGuard } from "@/lib/licensing";
import { getCurrentOrganization } from "@/lib/tenant";
import { submitDraft } from "@/lib/requisition-submit";
import { failed } from "@/lib/api-error";

/**
 * POST /api/requisitions/[id]/submit
 *
 * Moves an existing DRAFT requisition into the approval chain — needed for
 * requisitions created outside the one-shot intake flow (e.g. a punchout
 * cart, which lands in DRAFT deliberately so the requestor can review
 * supplier-returned line items before they enter approval).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

    const [profile, organization] = await Promise.all([
      prisma.user.findUnique({ where: { authId: user.id } }),
      getCurrentOrganization(),
    ]);
    if (!profile || !organization || profile.organizationId !== organization.id)
      return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

    { const blocked = moduleGuard(organization, "INTAKE_TO_PO"); if (blocked) return blocked; }
    const requisition = await prisma.requisition.findUnique({ where: { id } });
    if (!requisition || requisition.organizationId !== organization.id)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (requisition.status !== "DRAFT")
      return NextResponse.json({ error: "Only draft requisitions can be submitted" }, { status: 422 });

    const isOwner = requisition.requestorId === profile.id;
    const canSubmitOnBehalf = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
    if (!isOwner && !canSubmitOnBehalf)
      return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const r = await submitDraft({ requisition, organizationId: organization.id, origin: req.nextUrl.origin, actor: { id: profile.id, name: profile.name, role: profile.role, managerId: profile.managerId } });
    return NextResponse.json(r.json, { status: r.status });
  } catch (e) {
    return failed("requisitions/[id]/submit POST", e, "Your request couldn't be submitted. Please try again");
  }
}
