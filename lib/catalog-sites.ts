import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { siteKey, siteProblem } from "@/lib/supplier-sites";

// Something in a catalog can come from one of its supplier's sites. Left open, its orders go to whichever site suits the
// delivery, as everywhere else. Once that site or the supplier is stopped, it isn't offered until someone changes it.

/** What has to be known about an item, or a supplier's shop, to say whether it can be ordered. */
export const SOURCE = { supplier: { select: { name: true, status: true } }, site: { select: { name: true, active: true, takesOrders: true } } } as const;
type Source = { supplier: { name: string; status: string } | null; site: { name: string; active: boolean; takesOrders: boolean } | null };

/** Pure: why something can't be ordered at the moment, or null. */
export const notNow = ({ supplier: s, site }: Source): string | null =>
  s && (s.status === "BLOCKED" || s.status === "INACTIVE") ? `${s.name} isn't ordered from at the moment` : !site ? null : !site.active ? `${site.name} isn't ordered from any more` : !site.takesOrders ? `${site.name} doesn't take orders` : null;
/** An item with no supplier of its own comes from its catalog's supplier, when the catalog names one. Pure. */
export const withCatalogSupplier = <I extends { supplierId: string | null; supplier: unknown }, S>(item: I, catalog: { supplierId: string | null; supplier: S }) => (item.supplierId || !catalog.supplierId ? item : { ...item, supplierId: catalog.supplierId, supplier: catalog.supplier as unknown as I["supplier"] });
/** The same as a filter. */
export const ORDERABLE: { AND: Prisma.CatalogItemWhereInput[] } = { AND: [{ OR: [{ supplierId: null }, { supplier: { status: { in: ["ACTIVE", "PENDING_APPROVAL"] } } }] }, { OR: [{ siteId: null }, { site: { active: true, takesOrders: true } }] }] };

/** Why a catalog entry can't be tied to this site, or null. */
export async function siteRefusal(organizationId: string, supplierId: string | null | undefined, siteId: string | null | undefined): Promise<string | null> {
  if (!siteId) return null;
  const site = supplierId ? await prisma.supplierSite.findFirst({ where: { id: siteId, supplierId, organizationId } }) : null;
  return site ? siteProblem(site) : "That site doesn't belong to this supplier";
}

/** Pure: the site a row in an uploaded file means, by its name or the supplier's code for it. */
export function siteNamed<S extends { name: string; code: string | null }>(said: string, sites: S[]): S | null {
  const k = siteKey(said), byName = sites.find(s => siteKey(s.name) === k), byCode = sites.filter(s => s.code && siteKey(s.code) === k);
  return byName ?? (byCode.length === 1 ? byCode[0] : null);
}
