import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";
import { moduleGuard } from "@/lib/licensing";

/** Signed in, member of this workspace, PROCUREMENT or ADMIN, and the org holds the CONTRACTS module. */
export async function contractAccess(opts: { allowApprover?: boolean } = {}) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 }) };
  const org = await getMemberOrganization(user.id);
  if (!org) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const profile = await prisma.user.findFirst({ where: { authId: user.id, organizationId: org.id }, select: { id: true, name: true, email: true, role: true } });
  if (!profile) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  // Approvers can only reach the few endpoints that opt in (reviewing and deciding on a contract).
  const allowed = profile.role === "ADMIN" || profile.role === "PROCUREMENT" || (opts.allowApprover && profile.role === "APPROVER");
  if (!allowed) return { error: NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 }) };
  const blocked = moduleGuard(org, "CONTRACTS");
  if (blocked) return { error: blocked };
  return { org, profile };
}
