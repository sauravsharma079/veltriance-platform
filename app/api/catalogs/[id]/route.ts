import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrentOrganization } from "@/lib/tenant";
import { resolveReadActor } from "@/lib/api-auth";
import { failed } from "@/lib/api-error";
import { notNow, siteRefusal, SOURCE } from "@/lib/catalog-sites";
import { problem } from "@/lib/errors";

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const [profile, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!profile || !organization || profile.organizationId !== organization.id || profile.role !== "ADMIN") return null;
  return { profile, organization };
}

const log = (ctx: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>, action: "UPDATED" | "DELETED", c: { id: string; name: string }, details?: Record<string, unknown>) =>
  logAudit({ organizationId: ctx.organization.id, userId: ctx.profile.id, userName: ctx.profile.name, action, entity: "CATALOG", entityId: c.id, entityLabel: c.name, details });

const CATALOG_SELECT = {
  id: true, organizationId: true, name: true, type: true, status: true, description: true,
  supplierId: true, siteId: true, ...SOURCE,
  punchoutUrl: true, cxmlFromDomain: true, cxmlFromIdentity: true,
  cxmlToDomain: true, cxmlToIdentity: true, cxmlSenderDomain: true, cxmlSenderIdentity: true,
  createdAt: true, updatedAt: true,
  items: { where: { active: true }, orderBy: { name: "asc" as const }, include: SOURCE },
};
const names = <T extends Parameters<typeof notNow>[0]>(x: T) => ({ ...x, supplier: x.supplier && { name: x.supplier.name }, site: x.site && { name: x.site.name }, unavailable: notNow(x) });
const shown = <T extends Parameters<typeof notNow>[0] & { items: Parameters<typeof notNow>[0][] }>(c: T) => ({ ...names(c), items: c.items.map(names) });

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const auth = await resolveReadActor(req, "catalogs:read");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const catalog = await prisma.catalog.findFirst({
      where: { id, organizationId: auth.actor.organizationId },
      select: CATALOG_SELECT,
    });
    if (!catalog) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ catalog: shown(catalog) });
  } catch (e) { return failed("catalogs/[id] GET", e); }
}

const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  siteId: z.string().nullable().optional().transform(v => (v === "" ? null : v)),
  description: z.preprocess(emptyToUndefined, z.string().optional()),
  punchoutUrl: z.preprocess(emptyToUndefined, z.string().url().optional()),
  cxmlFromDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlFromIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlToDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlToIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSenderDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSenderIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSharedSecret: z.preprocess(emptyToUndefined, z.string().optional()),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const adminCtx = await requireAdmin();
    if (!adminCtx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const existing = await prisma.catalog.findFirst({ where: { id, organizationId: adminCtx.organization.id } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });

    if (parsed.data.punchoutUrl && parsed.data.punchoutUrl !== existing.punchoutUrl && existing.cxmlSharedSecret && !parsed.data.cxmlSharedSecret) return NextResponse.json({ error: "The address is changing, so enter the shared secret again" }, { status: 422 });
    const { siteId } = parsed.data;
    if (siteId && siteId !== existing.siteId) {
      const no = existing.type !== "PUNCHOUT" ? "Items in this catalog can come from different sites, so choose the site on each item" : await siteRefusal(existing.organizationId, existing.supplierId, siteId);
      if (no) return NextResponse.json({ error: no }, { status: 422 });
    }
    const catalog = await prisma.catalog.update({ where: { id }, data: parsed.data, select: CATALOG_SELECT });
    await log(adminCtx, "UPDATED", catalog, Object.fromEntries((["name", "status", "punchoutUrl"] as const).filter(k => catalog[k] !== existing[k]).map(k => [k, { from: existing[k], to: catalog[k] }])));
    return NextResponse.json({ catalog: shown(catalog) });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return NextResponse.json({ error: "A catalog with this name already exists" }, { status: 409 });
    return failed("catalogs/[id] PATCH", e);
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const adminCtx = await requireAdmin();
    if (!adminCtx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const existing = await prisma.catalog.findFirst({ where: { id, organizationId: adminCtx.organization.id } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await prisma.catalog.delete({ where: { id } });
    await log(adminCtx, "DELETED", existing);
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("catalogs/[id] DELETE", e); }
}
