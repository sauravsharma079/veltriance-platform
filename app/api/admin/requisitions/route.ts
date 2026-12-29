import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";
import { failed } from "@/lib/api-error";
export async function GET(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    // Same rule as /api/requisitions: only PROCUREMENT and ADMIN see the whole org.
    const profile = await prisma.user.findUnique({ where: { authId: user.id }, select: { id: true, role: true } });
    if (!profile) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const seesAll = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
    const limit = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get("limit") ?? "200") || 200, 1), 500);
    const requisitions = await prisma.requisition.findMany({
      where: seesAll ? { organizationId: org.id } : { organizationId: org.id, requestorId: profile.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { requestor: { select: { name: true, email: true } } },
    });
    return NextResponse.json({ requisitions });
  } catch (e) { return failed("admin/requisitions GET", e); }
}
