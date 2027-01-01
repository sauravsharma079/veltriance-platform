import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { activeDelegators } from "@/lib/approval-delegation";
import { soleAdminSteps } from "@/lib/approval-matrix";
import { canDecide, canSeeRequisition, currentStage } from "@/lib/requisition-access";
import { getCurrentOrganization } from "@/lib/tenant";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

  const [profile, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!profile || !organization || profile.organizationId !== organization.id) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  const requisition = await prisma.requisition.findUnique({
    where: { id },
    include: {
      requestor: { select: { name: true, email: true, department: true } },
      chartOfAccount: { select: { name: true, code: true } },
      lineItems: {
        include: { supplier: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      },
      watchers: { select: { userId: true } },
      approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } },
      // A requisition with lines from several suppliers gets one PO per supplier — list them all.
      purchaseOrders: { select: { id: true, poNumber: true, status: true, supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });

  const covering = await activeDelegators(profile.id);
  if (!requisition || requisition.organizationId !== organization.id || !canSeeRequisition(requisition, profile, covering)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // RequisitionLineItem.glCoaId is a plain string, not a Prisma relation (line items
  // can each reference a different chart of accounts), so resolve it manually rather
  // than via `include` — this is what lets GL coding be shown per line, not just once
  // for the whole requisition.
  const coaIds = Array.from(new Set(requisition.lineItems.map(li => li.glCoaId).filter((v): v is string => !!v)));
  const lineCoas = coaIds.length > 0
    ? await prisma.chartOfAccount.findMany({ where: { id: { in: coaIds }, organizationId: organization.id }, select: { id: true, name: true, code: true } })
    : [];
  const lineCoaMap = new Map(lineCoas.map(c => [c.id, c]));
  const requisitionWithLineCoas = {
    ...requisition,
    lineItems: requisition.lineItems.map(li => ({
      ...li,
      chartOfAccount: li.glCoaId ? (lineCoaMap.get(li.glCoaId) ?? null) : null,
    })),
  };

  const canAct = canDecide(requisition, profile, covering) || (await soleAdminSteps(organization.id, profile, requisition.requestorId, currentStage(requisition.approvalSteps))).length > 0;

  return NextResponse.json({ requisition: requisitionWithLineCoas, canAct });
}
