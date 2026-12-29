import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getCurrentOrganization } from "@/lib/tenant";
import { moduleGuard } from "@/lib/licensing";
import type { LicenseModuleKey } from "@/lib/license-catalog";

/** Signed in, a member of this workspace, holding one of `roles`, and (optionally) the org holds `module`. */
export async function orgAccess(opts: { roles: string[]; module?: LicenseModuleKey }) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 }) };
  // The address says which workspace is being asked for; the profile says which one they belong to. Both have to agree.
  const [org, person] = await Promise.all([getCurrentOrganization(), prisma.user.findUnique({ where: { authId: user.id }, select: { id: true, name: true, role: true, organizationId: true } })]);
  if (!org || !person || person.organizationId !== org.id) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const profile = { id: person.id, name: person.name, role: person.role };
  if (!opts.roles.includes(profile.role)) return { error: NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 }) };
  if (opts.module) { const blocked = moduleGuard(org, opts.module as never); if (blocked) return { error: blocked }; }
  return { org, profile };
}
