import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { workspaceCurrency } from "@/lib/intake/assist";
import { nameKey } from "@/lib/intake/supplier-match";
import { resolveUploadActor } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { errorMessage } from "@/lib/errors";
import { siteNamed } from "@/lib/catalog-sites";
import { siteProblem } from "@/lib/supplier-sites";
import { failed } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveUploadActor(req, "catalogs:write");
    if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { organizationId, userId, userName } = auth.actor;

    const { catalogId, rows } = await req.json() as { catalogId: string; rows: Record<string,string>[] };
    if (!catalogId || !Array.isArray(rows) || rows.length === 0)
      return NextResponse.json({ error: "catalogId and rows required" }, { status: 400 });

    const catalog = await prisma.catalog.findFirst({ where: { id: catalogId, organizationId } });
    if (!catalog) return NextResponse.json({ error: "Catalog not found" }, { status: 404 });
    if (catalog.type !== "HOSTED")
      return NextResponse.json({ error: "Items can only be uploaded to hosted catalogs" }, { status: 422 });

    const results = { created: 0, updated: 0, errors: [] as string[] };
    const [suppliers, usual] = await Promise.all([prisma.supplier.findMany({ where: { organizationId }, select: { id: true, name: true, code: true, sites: { select: { id: true, name: true, code: true, active: true, takesOrders: true } } } }), workspaceCurrency(organizationId)]);
    for (const row of rows) {
      try {
        const sku  = (row.sku  || row.SKU  || row.code || "").trim();
        const name = (row.name || row.Name || row.description || "").trim();
        if (!name) { results.errors.push("Row skipped: missing name"); continue; }
        const finalSku = sku || `ITEM-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        const category = (row.category || row.Category || "").trim();
        const unit = (row.unit || "").trim();
        const itemTypeRaw = (row.itemType || row.item_type || row.type || "").trim().toUpperCase();
        const itemType: "GOODS" | "SERVICES" = itemTypeRaw === "SERVICES" || itemTypeRaw === "SERVICE" ? "SERVICES" : "GOODS";
        const leadDaysRaw = row.leadDays || row.lead_days || "";
        const supplierName = (row.supplier || row.supplierName || row.supplier_name || "").trim();

        if (!category) { results.errors.push(`Row "${name}": missing category`); continue; }
        if (!unit) { results.errors.push(`Row "${name}": missing unit`); continue; }
        if (!leadDaysRaw) { results.errors.push(`Row "${name}": missing leadDays`); continue; }
        if (!supplierName) { results.errors.push(`Row "${name}": missing supplier`); continue; }

        // Only an exact name or code: "Dell" must not quietly become "Dell Financial Services".
        const matches = suppliers.filter(s => s.code?.toLowerCase() === supplierName.toLowerCase() || nameKey(s.name) === nameKey(supplierName));
        if (matches.length !== 1) { results.errors.push(`"${name}": ${matches.length ? `more than one supplier is called "${supplierName}". Use the supplier's code` : `no supplier is called "${supplierName}"`}`); continue; }
        const supplier = matches[0], priceRaw = (row.unitPrice || row.unit_price || row.price || "").replace(/,/g, "").trim(), unitPrice = Number(priceRaw), leadDays = Number(leadDaysRaw);
        if (!priceRaw || !Number.isFinite(unitPrice) || unitPrice < 0) { results.errors.push(`"${name}": the price has to be a number`); continue; }
        if (!Number.isInteger(leadDays) || leadDays < 0) { results.errors.push(`"${name}": lead days has to be a whole number`); continue; }
        const currency = (row.currency || usual).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) { results.errors.push(`"${name}": the currency has to be a three-letter code, like INR`); continue; }

        // Without a column for it, an item keeps the site it has, as long as it's still that supplier's.
        const siteSaid = row.site ?? row.siteName ?? row.site_name, site = siteSaid?.trim() ? siteNamed(siteSaid, supplier.sites) : null;
        if (siteSaid?.trim() && !site) { results.errors.push(`"${name}": ${supplier.name} has no site called "${siteSaid.trim()}"`); continue; }
        const shut = siteProblem(site);
        if (shut) { results.errors.push(`"${name}": ${shut}`); continue; }

        const data = {
          name,
          unitPrice,
          currency,
          category,
          itemType,
          supplierId: supplier.id,
          unit,
          leadDays,
          description: row.description || row.desc || null,
        };
        const existing = await prisma.catalogItem.findUnique({ where: { catalogId_sku: { catalogId, sku: finalSku } } });
        if (existing) {
          await prisma.catalogItem.update({ where: { id: existing.id }, data: { ...data, ...(siteSaid !== undefined || existing.supplierId !== supplier.id ? { siteId: site?.id ?? null } : {}) } });
          results.updated++;
        } else {
          await prisma.catalogItem.create({ data: { catalogId, sku: finalSku, ...data, siteId: site?.id ?? null } });
          results.created++;
        }
      } catch (e) {
        results.errors.push(`Row "${row.name || row.sku}": ${errorMessage(e, "couldn't be saved")}`);
      }
    }

    await logAudit({ organizationId, userId: userId ?? undefined, userName,
      action: "UPLOADED", entity: "CATALOG", entityId: catalogId, entityLabel: catalog.name,
      details: { created: results.created, updated: results.updated, total: rows.length } });

    return NextResponse.json(results);
  } catch (e) { return failed("upload/catalog-items POST", e); }
}
