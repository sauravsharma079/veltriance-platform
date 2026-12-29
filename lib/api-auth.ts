import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { createHash } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrganization } from "@/lib/tenant";

export type ApiContext = { clientId: string; clientName: string; organizationId: string; scopes: string[] };

function hashToken(t: string) { return createHash("sha256").update(t).digest("hex"); }

export async function validateApiRequest(
  req: NextRequest, requiredScope: string
): Promise<{ ctx: ApiContext } | { error: string; status: number }> {
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return { error: "Missing Authorization header", status: 401 };
  const tok = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(h.slice(7)) },
    include: { apiClient: true },
  });
  if (!tok)                      return { error: "Invalid token", status: 401 };
  if (tok.revokedAt)             return { error: "Token revoked", status: 401 };
  if (tok.expiresAt < new Date())return { error: "Token expired", status: 401 };
  if (!tok.apiClient.active)     return { error: "Client inactive", status: 403 };
  if (!tok.scopes.includes(requiredScope))
    return { error: `Insufficient scope. Required: ${requiredScope}`, status: 403 };
  return { ctx: { clientId: tok.apiClient.clientId, clientName: `${tok.apiClient.name} (API)`, organizationId: tok.apiClient.organizationId, scopes: tok.scopes } };
}

/** Who may do each of these from the app. An API client is limited by its scopes instead. Anything not listed is for Admins. */
const EVERYONE = ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"];
const SESSION_ROLES: Record<string, string[]> = { "requisitions:write": EVERYONE, "catalogs:read": EVERYONE, "suppliers:write": ["PROCUREMENT", "ADMIN"] };

export type UploadActor = { organizationId: string; userId: string | null; userName: string; source: "api" | "session" };

/**
 * Bulk-upload endpoints (CSV / integrator uploads) need to work two ways:
 * from the dashboard UI (Supabase session cookie) and from an external
 * caller with an OAuth 2.0 bearer token (Postman, an integration, etc).
 * Bearer takes priority when present so API callers never fall through
 * to a session check that will always reject them.
 */
export async function resolveUploadActor(
  req: NextRequest, requiredScope: string
): Promise<{ actor: UploadActor } | { error: string; status: number }> {
  if ((req.headers.get("authorization") ?? "").startsWith("Bearer ")) {
    const result = await validateApiRequest(req, requiredScope);
    if ("error" in result) return result;
    return { actor: { organizationId: result.ctx.organizationId, userId: null, userName: result.ctx.clientName, source: "api" } };
  }

  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { error: "You're not signed in. Sign in and try again", status: 401 };
  const org = await getCurrentOrganization();
  if (!org) return { error: "Not found", status: 404 };
  const profile = await prisma.user.findUnique({ where: { authId: user.id } });
  // The address only says which workspace is being asked for, so membership is checked too.
  if (!profile || profile.organizationId !== org.id) return { error: "Not found", status: 404 };
  if (!(SESSION_ROLES[requiredScope] ?? ["ADMIN"]).includes(profile.role)) return { error: "You don't have permission to do this", status: 403 };
  return { actor: { organizationId: org.id, userId: profile.id, userName: profile.name, source: "session" } };
}

/**
 * Same dual-auth shape as resolveUploadActor, for read endpoints that also
 * need to work both from the dashboard UI and from an external API caller
 * with a read-scoped bearer token (e.g. GET /api/catalogs).
 */
export async function resolveReadActor(
  req: NextRequest, requiredScope: string
): Promise<{ actor: UploadActor } | { error: string; status: number }> {
  return resolveUploadActor(req, requiredScope);
}

export type AdminActor = { profile: { id: string; name: string; role: string }; organizationId: string };

/**
 * Session-only admin gate (no bearer-token path — admin config endpoints are
 * dashboard-only). Several /api/admin/* routes were missing this check entirely
 * on their base (list/create) endpoints while their [id] (edit/delete) siblings
 * had it, which meant any authenticated org member — not just ADMIN — could hit
 * the unguarded ones (e.g. create a user with role: "ADMIN", or delete approval
 * rules). Use this on every /api/admin/* write route.
 */
export async function requireAdmin(): Promise<AdminActor | null> {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const [profile, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!profile || !organization || profile.role !== "ADMIN" || profile.organizationId !== organization.id) return null;
  return { profile: { id: profile.id, name: profile.name, role: profile.role }, organizationId: organization.id };
}

export const apiOk  = (data: unknown, meta?: Record<string, unknown>) => Response.json({ ...meta, data });
export const apiErr = (msg: string, status: number) => Response.json({ error: msg }, { status });

export function parsePagination(req: NextRequest) {
  const u = new URL(req.url);
  const o = parseInt(u.searchParams.get("offset") ?? "0");
  const l = Math.min(parseInt(u.searchParams.get("limit") ?? "50"), 200);
  return { offset: isNaN(o) ? 0 : o, limit: isNaN(l) ? 50 : l };
}

export function pagMeta(total: number, offset: number, limit: number, base: string) {
  return { pagination: { total, offset, limit,
    ...(offset + limit < total ? { next: `${base}?offset=${offset + limit}&limit=${limit}` } : {}),
    ...(offset > 0 ? { prev: `${base}?offset=${Math.max(0, offset - limit)}&limit=${limit}` } : {}),
  }};
}
