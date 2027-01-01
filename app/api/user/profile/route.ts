import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getCurrentOrganization } from "@/lib/tenant";
import { problem } from "@/lib/errors";

const profileSchema = z.object({
  employeeId: z.string().optional(),
  department: z.string().trim().max(120).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  businessUnit: z.string().optional(),
  country: z.string().optional(),
  currency: z.string().optional(),
  onboardingComplete: z.boolean().optional(),
});

export async function GET() {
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
    return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
  }
  const { inviteToken: _t, authId: _a, ...mine } = profile; // sign-in details, not profile details
  return NextResponse.json({ profile: mine, organizationName: organization.name });
}

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

  const [existing, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!existing || !organization || existing.organizationId !== organization.id) {
    return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  }

  // employeeId must stay unique within the org; drop it if blank so we don't violate the constraint
  const data = { ...parsed.data };
  if (!data.employeeId) delete data.employeeId;

  const updated = await prisma.user.update({
    where: { authId: user.id },
    data, omit: { inviteToken: true, authId: true },
  });

  return NextResponse.json({ profile: updated });
}
