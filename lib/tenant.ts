import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { TENANT_HEADER } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

/** The subdomain segment for the current request, or null if we're on the root domain. */
export async function getCurrentSlug(): Promise<string | null> {
  const headersList = await headers();
  const slug = headersList.get(TENANT_HEADER);
  return slug && slug.length > 0 ? slug : null;
}

/**
 * The workspace being asked for. On a workspace's own address ("acme.app…") the address says which. On the shared address
 * everyone uses, it's the workspace of whoever is signed in, so one address serves every customer. Null when neither says.
 *
 * Like the address, this is a claim and not a permission: the sign-in is read from the cookie without being checked here.
 * Anything that shows or changes data must also check the person with Supabase and that they belong to what this returns
 * (getMemberOrganization, orgAccess, getCurrentUser and requireAdmin all do).
 */
export async function getCurrentOrganization() {
  const slug = await getCurrentSlug();
  if (slug) return prisma.organization.findUnique({ where: { slug } });
  const authId = await claimedSignIn();
  return authId ? (await prisma.user.findUnique({ where: { authId }, select: { organization: true } }))?.organization ?? null : null;
}

/** Who the session cookie says is signed in. Unverified on purpose: see getCurrentOrganization. */
async function claimedSignIn(): Promise<string | null> {
  const token = (await (await createClient()).auth.getSession()).data.session?.access_token;
  try { const sub = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub; return typeof sub === "string" ? sub : null; }
  catch { return null; }
}

/**
 * Like getCurrentOrganization, but only returns the org if the signed-in user
 * actually belongs to it. The subdomain alone says which tenant is being asked
 * for, not who is allowed to see it — without this check, any signed-in user
 * from org A could read org B's data by visiting B's subdomain.
 */
export async function getMemberOrganization(authId: string) {
  const org = await getCurrentOrganization();
  if (!org) return null;
  const member = await prisma.user.findFirst({ where: { authId, organizationId: org.id }, select: { id: true } });
  return member ? org : null;
}

/** Slug validation shared by the create-organization form and the API route. */
export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(slug);
}

const RESERVED_SLUGS = ["www", "app", "api", "admin", "dashboard", "home", "settings", "support", "help", "mail", "status", "login", "signup", "auth"];

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.includes(slug.toLowerCase());
}
