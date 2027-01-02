import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { getCurrentOrganization } from "@/lib/tenant";
import { resolveReadActor } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { failed } from "@/lib/api-error";
import { notNow, siteRefusal, SOURCE, withCatalogSupplier } from "@/lib/catalog-sites";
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

// Never return the shared secret to any client.
const CATALOG_SELECT = {
  id: true, organizationId: true, name: true, type: true, status: true, description: true,
  supplierId: true, siteId: true, ...SOURCE,
  punchoutUrl: true, cxmlFromDomain: true, cxmlFromIdentity: true,
  cxmlToDomain: true, cxmlToIdentity: true, cxmlSenderDomain: true, cxmlSenderIdentity: true,
  createdAt: true, updatedAt: true,
  _count: { select: { items: true } },
};
/** Names only, and whether it can be ordered right now. */
const shown = <T extends Parameters<typeof notNow>[0]>(x: T) => ({ ...x, supplier: x.supplier && { name: x.supplier.name }, site: x.site && { name: x.site.name }, unavailable: notNow(x) });

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveReadActor(req, "catalogs:read");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { organizationId } = auth.actor;

    const type = req.nextUrl.searchParams.get("type");
    const status = req.nextUrl.searchParams.get("status");
    const includeItems = req.nextUrl.searchParams.get("includeItems") === "true";

    const catalogs = await prisma.catalog.findMany({
      where: {
        organizationId,
        ...(type ? { type: type as any } : {}),
        ...(status ? { status: status as any } : {}),
      },
      select: includeItems
        ? { ...CATALOG_SELECT, items: { where: { active: true }, orderBy: { name: "asc" }, include: SOURCE } }
        : CATALOG_SELECT,
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ catalogs: catalogs.map(({ items, ...c }: (typeof catalogs)[number] & { items?: (Parameters<typeof notNow>[0] & { supplierId: string | null })[] }) => ({ ...shown(c), ...(items && { items: items.map(i => shown(withCatalogSupplier(i, c))) }) })) });
  } catch (e) { return failed("catalogs GET", e); }
}

const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);

const createSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["HOSTED", "PUNCHOUT"]),
  description: z.preprocess(emptyToUndefined, z.string().optional()),
  supplierId: z.preprocess(emptyToUndefined, z.string().optional()),
  siteId: z.preprocess(emptyToUndefined, z.string().nullish()),
  punchoutUrl: z.preprocess(emptyToUndefined, z.string().url().optional()),
  cxmlFromDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlFromIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlToDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlToIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSenderDomain: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSenderIdentity: z.preprocess(emptyToUndefined, z.string().optional()),
  cxmlSharedSecret: z.preprocess(emptyToUndefined, z.string().optional()),
}).refine(d => d.type !== "PUNCHOUT" || !!d.punchoutUrl, {
  message: "punchoutUrl is required for punchout catalogs",
}).refine(d => d.type !== "HOSTED" || !!d.description, {
  message: "description is required for hosted catalogs",
}).refine(d => d.type === "PUNCHOUT" || !d.siteId, {
  message: "Items in this catalog can come from different sites, so choose the site on each item",
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAdmin();
    if (!ctx) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });

    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data;

    const outside = await outsideWorkspace(ctx.organization.id, { suppliers: [d.supplierId] }) ?? await siteRefusal(ctx.organization.id, d.supplierId, d.siteId);
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    const catalog = await prisma.catalog.create({
      data: { organizationId: ctx.organization.id, ...d },
      select: CATALOG_SELECT,
    });
    await logAudit({
      organizationId: ctx.organization.id, userId: ctx.profile.id, userName: ctx.profile.name,
      action: "CREATED", entity: "CATALOG", entityId: catalog.id, entityLabel: catalog.name,
      details: { type: catalog.type },
    });
    return NextResponse.json({ catalog: shown(catalog) }, { status: 201 });
  } catch (e) {
    if (e?.code === "P2002") return NextResponse.json({ error: "A catalog with this name already exists" }, { status: 409 });
    return failed("catalogs POST", e);
  }
}
