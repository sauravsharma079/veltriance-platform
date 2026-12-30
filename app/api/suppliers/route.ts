import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";
import { supplierAskedFor } from "@/lib/intake/onboarding";
import { orgAccess } from "@/lib/org-access";
import { PRIVATE_FIELDS, createSupplier } from "@/lib/supplier-change";
import { failed } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const q = req.nextUrl.searchParams.get("q") ?? "";
    const status = req.nextUrl.searchParams.get("status");
    const stage = req.nextUrl.searchParams.get("stage");
    const suppliers = await prisma.supplier.findMany({
      where: {
        organizationId: org.id,
        ...(status ? { status: status as any } : {}),
        ...(stage ? { onboardingStage: stage as any } : {}),
        ...(q ? { OR: [
          { name: { contains: q, mode: "insensitive" } },
          { code: { contains: q, mode: "insensitive" } },
          { category: { contains: q, mode: "insensitive" } },
        ]} : {}),
      },
      orderBy: [{ preferred: "desc" }, { name: "asc" }],
      take: 200, omit: PRIVATE_FIELDS,
    });
    return NextResponse.json({ suppliers });
  } catch (e) { return failed("suppliers GET", e); }
}

/** Anyone can ask for a new supplier. It can't be ordered from until it's onboarded and approved. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const r = await createSupplier({ organizationId: a.org.id, actor: a.profile, body: await req.json().catch(() => null) });
  if (r.ok === false) return NextResponse.json({ error: r.error }, { status: r.status });
  // Procurement decides for themselves when to invite someone they add. Anyone else has just asked for it to start.
  if (a.profile.role !== "PROCUREMENT" && a.profile.role !== "ADMIN") await supplierAskedFor({ org: a.org, supplier: r.supplier, asker: a.profile.name, origin: new URL(req.url).origin }).catch(e => console.error("[suppliers] Procurement not told:", e));
  return NextResponse.json({ supplier: r.supplier }, { status: 201 });
}
