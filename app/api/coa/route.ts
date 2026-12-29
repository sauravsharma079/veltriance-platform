import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";

// Public (auth-required) endpoint for users to fetch COAs when filling forms
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

  const organization = await getMemberOrganization(user.id);
  if (!organization) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });

  const [coas, lookupTypes] = await Promise.all([
    prisma.chartOfAccount.findMany({
      where: { organizationId: organization.id, isActive: true },
      orderBy: { name: "asc" },
      include: {
        segments: {
          orderBy: { position: "asc" },
          include: { values: { where: { isActive: true }, orderBy: { code: "asc" } } },
        },
      },
    }),
    // Return all lookup values grouped by type — the GL panel uses these for linked segments
    prisma.lookup.findMany({
      where: { organizationId: organization.id, active: true },
      orderBy: [{ type: "asc" }, { sortOrder: "asc" }],
      select: { type: true, code: true, label: true },
    }),
  ]);

  return NextResponse.json({ coas, lookupValues: lookupTypes });
}
