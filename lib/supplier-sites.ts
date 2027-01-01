// One supplier, several places. What's approved, assessed and signed belongs to the supplier; a site only says where its
// orders go and where its goods come from. No database, so the forms work out the same answer as the server.

type Method = "EMAIL" | "CXML" | "MANUAL";
export type Place = { addressLine1?: string | null; addressLine2?: string | null; city: string | null; state: string | null; postalCode: string | null; country: string | null };
export type Site = Place & { id: string; name: string; isMain: boolean; takesOrders: boolean; active: boolean };
export type Contactable = { contactName: string | null; contactEmail: string | null; poTransmissionMethod: Method | null; cxmlEndpoint: string | null; paymentTerms: string | null };
/** Where earlier orders went, latest first. */
export type Past = { siteId: string; to: string | null }[];

export const MAIN = "Main site";
export const siteKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export const placeText = (p: Place, full = false) => [...(full ? [p.addressLine1, p.addressLine2] : []), p.city, p.state, ...(full ? [p.postalCode] : []), p.country].filter(Boolean).join(", ");
/** Sites that can be ordered from now. */
export const ordering = <T extends Pick<Site, "active" | "takesOrders">>(sites: T[]): T[] => sites.filter(s => s.active && s.takesOrders);

const words = (t: string) => ` ${t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** Whether an address names this place. Short codes like IN or MH have to be in capitals, because "in" is also a word. */
function names(address: string, part: string | null): boolean {
  const p = part?.trim();
  if (!p || p.length < 2) return false;
  return p.length < 4 && /^\D+$/.test(p) ? words(address).includes(words(p.toUpperCase())) : words(address).toLowerCase().includes(words(p).toLowerCase());
}
const same = (a: string, b: string) => words(a).toLowerCase() === words(b).toLowerCase();

/** Pure: which site an order would normally go to, and why. `why` is empty when nothing points to it over the others. Null when nowhere takes orders. */
export function suggestSite<T extends Site>(all: T[], o: { deliverTo?: string | null; past?: Past }): { site: T; why: string } | null {
  const sites = ordering(all), to = o.deliverTo?.trim() ?? "", past = (o.past ?? []).filter(p => sites.some(s => s.id === p.siteId)), at = (id: string) => sites.find(s => s.id === id)!;
  if (sites.length === 0) return null;
  if (sites.length === 1) return { site: sites[0], why: "the only site that takes orders" };
  if (to) {
    // What people chose for this address before beats anything a map would say.
    const before = past.find(p => p.to && same(p.to, to));
    if (before) return { site: at(before.siteId), why: "it took the last order for this address" };
    const code = sites.filter(s => names(to, s.postalCode));
    if (code.length === 1) return { site: code[0], why: "it has the same postal code as the delivery address" };
    const city = sites.filter(s => names(to, s.city)), state = sites.filter(s => names(to, s.state));
    const near = city.length ? city : state;
    if (near.length) return { site: best(near, past), why: city.length ? `it's in ${near[0].city}, where this is going` : `it's in ${near[0].state}, where this is going` };
  }
  if (past.length) return { site: at(past[0].siteId), why: "it took the last order" };
  const main = sites.find(s => s.isMain);
  return main ? { site: main, why: "" } : { site: [...sites].sort((a, b) => a.name.localeCompare(b.name))[0], why: "" };
}
/** Several fit: the one ordered from most recently, then the main one. */
const best = <T extends Site>(sites: T[], past: Past): T => sites.find(s => s.id === past.find(p => sites.some(x => x.id === p.siteId))?.siteId) ?? sites.find(s => s.isMain) ?? sites[0];

/** Pure: everything an order takes from the supplier, or from the site it's placed with. Anything the site doesn't say comes from the supplier. */
export function orderDetails(supplier: Contactable, site?: Contactable | null) {
  return {
    supplierEmail: site?.contactEmail ?? supplier.contactEmail,
    routingMethod: site?.poTransmissionMethod ?? supplier.poTransmissionMethod ?? ("EMAIL" as Method),
    cxmlEndpoint: site?.cxmlEndpoint ?? supplier.cxmlEndpoint,
    paymentTerms: site?.paymentTerms ?? supplier.paymentTerms,
  };
}

/** Pure: who to greet. A site with its own address but nobody's name isn't greeted as the person at head office. */
export const greeting = (supplier: { contactName: string | null } | null | undefined, site?: { contactName: string | null; contactEmail: string | null } | null, otherwise = "Supplier") =>
  site?.contactName ?? (site?.contactEmail ? otherwise : supplier?.contactName ?? otherwise);

/** "Nova Industries, Pune plant". The main site goes without saying, unless it was given a name of its own. */
export const withSite = (supplier: string, site?: { name: string } | null) => (site && site.name !== MAIN ? `${supplier}, ${site.name}` : supplier);

/** "Takes orders and ships goods": what happens at a site. */
export function purpose(s: { takesOrders: boolean; shipsGoods: boolean; getsPaid: boolean }): string {
  const does = [s.takesOrders && "takes orders", s.shipsGoods && "ships goods", s.getsPaid && "gets paid"].filter((x): x is string => !!x), t = does.length > 1 ? `${does.slice(0, -1).join(", ")} and ${does[does.length - 1]}` : does[0] ?? "";
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${s.takesOrders ? "" : ", but doesn't take orders"}`;
}

/** Pure: why an order can't go to this site, or null if it can. */
export const siteProblem = (site: { name: string; active: boolean; takesOrders: boolean } | null | undefined): string | null =>
  !site ? null : !site.active ? `${site.name} isn't ordered from any more. Choose another of their sites` : !site.takesOrders ? `${site.name} doesn't take orders. Choose another of their sites` : null;

/** What a form needs to offer a supplier's sites. Only suppliers with a choice are listed. */
export type SiteChoice = { sites: (Site & Partial<Contactable> & { currency?: string | null })[]; past: Past };
