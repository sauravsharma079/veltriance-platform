import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { getCurrentOrganization } from "@/lib/tenant";
import { failed } from "@/lib/api-error";
import { siteRefusal } from "@/lib/catalog-sites";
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

const log = (ctx: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>, action: "UPDATED" | "DELETED", catalog: { id: string; name: string }, item: string) =>
  logAudit({ organizationId: ctx.organization.id, userId: ctx.profile.id, userName: ctx.profile.name, action, entity: "CATALOG", entityId: catalog.id, entityLabel: `${item} in ${catalog.name}` });

async function loadOwnedItem(id: string, itemId: string, organizationId: string) {
  const item = await prisma.catalogItem.findFirst({ where: { id: itemId, catalogId: id }, include: { catalog: true } });
  if (!item || item.catalog.organizationId !== organizationId) return null;
  return item;
}

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  unitPrice: z.coerce.number().nonnegative().optional(),
  currency: z.string().optional(),
  category: z.string().optional(),
  supplierId: z.string().optional(),
  siteId: z.string().nullable().optional().transform(v => (v === "" ? null : v)),
  unit: z.string().optional(),
  leadDays: z.coerce.number().int().nonnegative().optional(),
  description: z.string().optional(),
  active: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; itemId: string }> }) {
  try {
    const { id, itemId } = await ctx.params;
    const adminCtx = await requireAdmin();
    if (!adminCtx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const existing = await loadOwnedItem(id, itemId, adminCtx.organization.id);
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });

    const outside = await outsideWorkspace(adminCtx.organization.id, { suppliers: [parsed.data.supplierId] });
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    // A site belongs to one supplier, so it goes when the supplier does.
    const supplierId = parsed.data.supplierId ?? existing.supplierId, moved = supplierId !== existing.supplierId, siteId = parsed.data.siteId ?? (parsed.data.siteId === undefined && !moved ? existing.siteId : null);
    const no = siteId !== existing.siteId || moved ? await siteRefusal(adminCtx.organization.id, supplierId, siteId) : null;
    if (no) return NextResponse.json({ error: no }, { status: 422 });
    const item = await prisma.catalogItem.update({ where: { id: itemId }, data: { ...parsed.data, siteId } });
    await log(adminCtx, "UPDATED", existing.catalog, item.name);
    return NextResponse.json({ item });
  } catch (e) { return failed("catalogs/[id]/items/[itemId] PATCH", e); }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string; itemId: string }> }) {
  try {
    const { id, itemId } = await ctx.params;
    const adminCtx = await requireAdmin();
    if (!adminCtx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const existing = await loadOwnedItem(id, itemId, adminCtx.organization.id);
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await prisma.catalogItem.delete({ where: { id: itemId } });
    await log(adminCtx, "DELETED", existing.catalog, existing.name);
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("catalogs/[id]/items/[itemId] DELETE", e); }
}
