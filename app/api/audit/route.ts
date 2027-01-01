import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getMemberOrganization } from "@/lib/tenant";
import { getAuditLogs } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { activeDelegators } from "@/lib/approval-delegation";
import { canSeeRequisition } from "@/lib/requisition-access";
import { failed } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const entity   = req.nextUrl.searchParams.get("entity") ?? undefined;
    const entityId = req.nextUrl.searchParams.get("entityId") ?? undefined;
    const action   = req.nextUrl.searchParams.get("action") ?? undefined;
    const limit    = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get("limit") ?? "200") || 200, 1), 500);
    // The company-wide trail is for the buying team; one request's trail is for whoever may open that request.
    const profile = await prisma.user.findFirst({ where: { authId: user.id, organizationId: org.id }, select: { id: true, role: true } });
    if (!profile) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") {
      if (!entityId) return NextResponse.json({ logs: [] });
      const request = await prisma.requisition.findFirst({ where: { id: entityId, organizationId: org.id }, select: { requestorId: true, approvalSteps: true, watchers: { select: { userId: true } } } });
      if (!request || !canSeeRequisition(request, profile, await activeDelegators(profile.id))) return NextResponse.json({ logs: [] });
    }
    const logs = await getAuditLogs(org.id, { entity, entityId, action, limit });
    return NextResponse.json({ logs });
  } catch (e) { return failed("audit GET", e); }
}
