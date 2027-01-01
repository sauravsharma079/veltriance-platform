import type { Prisma, Supplier, SupplierSite } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { sendEmail } from "@/lib/email";
import { tellErp } from "@/lib/erp/keep";
import { problem } from "@/lib/errors";
import { rematchInvoicesForSupplier } from "@/lib/invoicing";
import { prisma } from "@/lib/prisma";
import { readBank, sameBank, type Details } from "@/lib/site-bank";
import { enterAccount } from "@/lib/site-bank-server";
import { otherApprovers } from "@/lib/supplier-approval";
import { editSchema } from "@/lib/supplier-fields";
import { MAIN, ordering, orderDetails, siteKey, siteProblem, suggestSite, type Past, type SiteChoice } from "@/lib/supplier-sites";

type Db = Prisma.TransactionClient | typeof prisma;
type Actor = { id?: string; name: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });
export const MAX_SITES = 200;

// ─── Choosing one ────────────────────────────────────────────────────────────

const ADDRESS = { addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true } as const;
type Home = { [K in keyof typeof ADDRESS]: string | null } & { onboardingProfile?: { regAddressLine1: string | null; regCity: string | null; regState: string | null; regPostal: string | null } | null };
export const HOME = { ...ADDRESS, onboardingProfile: { select: { regAddressLine1: true, regCity: true, regState: true, regPostal: true } } } as const;
/** The main site is where the supplier is, so its address is never kept twice. */
export function atHome<T extends SupplierSite>(site: T, s: Home): T {
  if (!site.isMain) return site;
  const p = s.onboardingProfile, own = s.addressLine1 || s.city || s.postalCode;
  return { ...site, ...(own || !p ? { addressLine1: s.addressLine1, addressLine2: s.addressLine2, city: s.city, state: s.state, postalCode: s.postalCode } : { addressLine1: p.regAddressLine1, addressLine2: null, city: p.regCity, state: p.regState, postalCode: p.regPostal }), country: s.country };
}
const BY_NAME = [{ isMain: "desc" as const }, { name: "asc" as const }];

/** The sites of these suppliers and where their latest orders went. A supplier with one location isn't in it. */
export async function sitesOf(organizationId: string, supplierIds: string[], db: Db = prisma): Promise<Map<string, { sites: SupplierSite[]; past: Past }>> {
  const ids = [...new Set(supplierIds)], out = new Map<string, { sites: SupplierSite[]; past: Past }>();
  if (ids.length === 0) return out;
  const rows = await db.supplierSite.findMany({ where: { organizationId, supplierId: { in: ids } }, include: { supplier: { select: HOME } }, orderBy: BY_NAME });
  if (rows.length === 0) return out;
  const orders = await db.purchaseOrder.findMany({ where: { organizationId, supplierId: { in: [...new Set(rows.map(r => r.supplierId))] }, siteId: { not: null }, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 1000, select: { supplierId: true, siteId: true, deliveryAddress: true } });
  for (const { supplier, ...r } of rows) {
    const x = out.get(r.supplierId) ?? { sites: [], past: [] };
    x.sites.push(atHome(r, supplier)); out.set(r.supplierId, x);
  }
  for (const o of orders) out.get(o.supplierId!)!.past.push({ siteId: o.siteId!, to: o.deliveryAddress });
  return out;
}

/** For the forms: suppliers with more than one site to order from. Addresses only, unless `contacts` are wanted too. */
export async function siteChoices(organizationId: string, contacts: boolean, supplierIds?: string[], /** How many it takes to be worth offering. */ least = 2): Promise<Record<string, SiteChoice>> {
  const ids = supplierIds ?? (await prisma.supplierSite.findMany({ where: { organizationId, active: true, takesOrders: true, supplier: { status: { in: ["ACTIVE", "PENDING_APPROVAL"] } } }, distinct: ["supplierId"], select: { supplierId: true } })).map(x => x.supplierId);
  const all = await sitesOf(organizationId, ids), out: Record<string, SiteChoice> = {};
  for (const [id, { sites, past }] of all) {
    const open = ordering(sites);
    if (open.length < least) continue;
    out[id] = { past: past.slice(0, 100), sites: open.map(s => ({ id: s.id, name: s.name, isMain: s.isMain, takesOrders: s.takesOrders, active: s.active, addressLine1: s.addressLine1, city: s.city, state: s.state, postalCode: s.postalCode, country: s.country,
      ...(contacts && { contactName: s.contactName, contactEmail: s.contactEmail, poTransmissionMethod: s.poTransmissionMethod, cxmlEndpoint: s.cxmlEndpoint, paymentTerms: s.paymentTerms, currency: s.currency }) })) };
  }
  return out;
}

/** The site an order goes to: the one chosen if it still takes orders, otherwise the likeliest. Null for a supplier with one location. */
export function settle(all: Map<string, { sites: SupplierSite[]; past: Past }>, supplierId: string | null | undefined, siteId: string | null | undefined, deliverTo: string | null | undefined): SupplierSite | null {
  const x = supplierId ? all.get(supplierId) : undefined;
  if (!x) return null;
  const chosen = x.sites.find(s => s.id === siteId);
  return chosen && !siteProblem(chosen) ? chosen : suggestSite(x.sites, { deliverTo, past: x.past })?.site ?? null;
}

/** A site someone picked, checked: it's this supplier's, and it takes orders. Without a pick, the likeliest one. */
export async function pickSite(o: { organizationId: string; supplierId: string; siteId?: string | null; deliverTo?: string | null }): Promise<{ ok: true; site: SupplierSite | null } | { ok: false; error: string }> {
  const all = await sitesOf(o.organizationId, [o.supplierId]);
  if (o.siteId) {
    const s = all.get(o.supplierId)?.sites.find(x => x.id === o.siteId), no = s ? siteProblem(s) : "That site doesn't belong to this supplier";
    if (no) return { ok: false, error: no };
  }
  return { ok: true, site: settle(all, o.supplierId, o.siteId, o.deliverTo) };
}

// ─── Keeping them ────────────────────────────────────────────────────────────

const e = editSchema.shape;
const text = (max = 200) => z.string().trim().max(max).nullish().transform(v => (v === undefined ? undefined : v || null));
const fields = z.object({
  name: z.string({ error: "Give the site a name, like Pune plant" }).trim().min(1, "Give the site a name, like Pune plant").max(120).transform(n => n.replace(/\s+/g, " ")),
  code: text(50), takesOrders: z.boolean(), shipsGoods: z.boolean(), getsPaid: z.boolean(),
  addressLine1: text(), addressLine2: text(), city: text(), state: text(), postalCode: text(30), country: text(80),
  contactName: text(), contactEmail: e.contactEmail, contactPhone: text(50), poTransmissionMethod: e.poTransmissionMethod, cxmlEndpoint: e.cxmlEndpoint,
  paymentTerms: text(100), currency: z.union([z.literal(""), z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR")]).nullish().transform(v => (v === undefined ? undefined : v || null)), taxId: text(50),
});
const addSchema = fields.extend({ takesOrders: z.boolean().default(true), shipsGoods: z.boolean().default(false), getsPaid: z.boolean().default(false) }), editSite = fields.partial();
type Fields = Partial<Omit<z.infer<typeof fields>, "name">> & { name?: string };
const PLACE = Object.keys(ADDRESS) as (keyof typeof ADDRESS)[];

/** Pure: what's wrong with a supplier's sites as they'd be, or null. */
export function setProblem(sites: { name: string; active: boolean; takesOrders: boolean; shipsGoods: boolean; getsPaid?: boolean }[]): string | null {
  if (sites.length === 0) return null;
  const seen = new Set<string>();
  for (const s of sites) {
    if (seen.has(siteKey(s.name))) return `There's already a site called ${s.name}`;
    seen.add(siteKey(s.name));
    if (!s.takesOrders && !s.shipsGoods && !s.getsPaid) return `Say what ${s.name} is for: taking orders, shipping goods or getting paid`;
  }
  if (sites.length > MAX_SITES) return `A supplier can have up to ${MAX_SITES} sites`;
  return ordering(sites).length === 0 ? "At least one site has to take orders. To stop ordering from all of them, stop using the supplier instead" : null;
}

class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }
/** One change at a time for each supplier, so two people can't both add the first site or stop the last one. */
async function changing<T>(supplierId: string, run: (tx: Prisma.TransactionClient, sites: SupplierSite[]) => Promise<T>) {
  try {
    return { ok: true as const, value: await prisma.$transaction(async tx => {
      await tx.supplier.update({ where: { id: supplierId }, data: { updatedAt: new Date() }, select: { id: true } });
      const value = await run(tx, await tx.supplierSite.findMany({ where: { supplierId }, orderBy: BY_NAME }));
      const no = setProblem(await tx.supplierSite.findMany({ where: { supplierId } }));
      if (no) throw new Refused(422, no);
      return value;
    }, { timeout: 15_000 }) };
  } catch (x) {
    if (x instanceof Refused) return fail(x.status, x.message);
    if ((x as { code?: string }).code === "P2002") return fail(409, "There's already a site with that name");
    throw x;
  }
}
/** The supplier's own place becomes a site of its own once there's a second one. */
export const withMain = async (tx: Prisma.TransactionClient, s: { id: string; organizationId: string }, sites: { isMain: boolean }[], main: { name?: string; takesOrders?: boolean } = {}) => {
  if (sites.some(x => x.isMain)) return;
  await tx.supplierSite.create({ data: { organizationId: s.organizationId, supplierId: s.id, name: main.name ?? MAIN, isMain: true, takesOrders: main.takesOrders ?? true, shipsGoods: true } });
};

type Who = Pick<Supplier, "id" | "organizationId" | "name" | "status" | "contactName" | "contactEmail" | "cxmlEndpoint" | "poTransmissionMethod">;
async function check(s: Who, d: Fields): Promise<string | null> {
  if (d.poTransmissionMethod === "CXML" && !d.cxmlEndpoint && !s.cxmlEndpoint) return "Add the cXML address this site's orders go to";
  return d.contactEmail ? supplierSideProblem(s.organizationId, [d.contactEmail]) : null;
}

/** The supplier hears about a new place for their orders at the addresses we had, in case it wasn't their idea. */
async function tell(s: Who, site: string, now: string | null, before: string | null, by?: string) {
  const to = [...new Set([s.contactEmail, before].flatMap(x => (x ? [x.toLowerCase()] : [])))].filter(x => x !== now?.toLowerCase());
  if (to.length === 0) return;
  const [org, others] = await Promise.all([prisma.organization.findUniqueOrThrow({ where: { id: s.organizationId }, select: { name: true } }), otherApprovers(s.organizationId, by ?? "")]);
  await Promise.all(to.map(async x => {
    const r = await sendEmail({ to: x, replyTo: others[0]?.email, subject: `${org.name} changed where orders for ${s.name}, ${site} go`,
      text: `Hello ${x === s.contactEmail?.toLowerCase() ? s.contactName ?? s.name : s.name},\n\n${org.name} now sends orders for ${s.name}, ${site} to ${now ?? "your main contact address"}${before ? `. They used to go to ${before}` : ""}.\n\nIf that's right, there's nothing to do.\n\nIf you didn't expect it, please ${others.length ? "reply to this email or phone" : "phone"} someone you know at ${org.name} straight away.\n\n${org.name}` });
    if (r.sent === false) console.error("[sites] supplier not told:", r.reason);
  }));
}
/** Only the people who pay say where money goes. */
const PAYS = "Only Procurement or an Admin can change whether a site is paid into its own account";
const log = (s: Who, actor: Actor, details: Record<string, unknown>) => logAudit({ organizationId: s.organizationId, userId: actor.id, userName: actor.name, action: "UPDATED", entity: "SUPPLIER", entityId: s.id, entityLabel: s.name, details });

export async function addSite(o: { supplier: Who; actor: Actor; body: unknown; /** May say that it's paid into its own account. */ pays: boolean }) {
  const p = addSchema.safeParse(o.body), { supplier: s, actor } = o;
  if (p.success === false) return fail(422, problem(p.error));
  if (p.data.getsPaid && !o.pays) return fail(403, PAYS);
  const wrong = await check(s, p.data);
  if (wrong) return fail(422, wrong);
  const r = await changing(s.id, async (tx, sites) => { await withMain(tx, s, sites); return tx.supplierSite.create({ data: { ...p.data, name: p.data.name!, organizationId: s.organizationId, supplierId: s.id } }); });
  if (r.ok === false) return r;
  await log(s, actor, { site: r.value.name, siteDone: "added", ...(r.value.contactEmail && { contactEmail: { from: null, to: r.value.contactEmail } }) });
  tellErp(s.id);
  if (r.value.takesOrders && r.value.contactEmail) await tell(s, r.value.name, r.value.contactEmail, null, actor.id).catch(x => console.error("[sites] supplier not told:", x));
  return { ok: true as const, site: r.value };
}

export async function changeSite(o: { supplier: Who; actor: Actor; siteId: string; body: unknown; pays: boolean }) {
  const p = editSite.safeParse(o.body), { supplier: s, actor } = o;
  if (p.success === false) return fail(422, problem(p.error));
  const r = await changing(s.id, async (tx, sites) => {
    const was = sites.find(x => x.id === o.siteId);
    if (!was) throw new Refused(404, "This site isn't there any more. Reload the page");
    const d = Object.fromEntries(Object.entries(p.data).filter(([k, v]) => v !== undefined && v !== was[k as keyof SupplierSite])) as Fields;
    if (was.isMain && PLACE.some(k => d[k])) throw new Refused(422, "The main site is where the supplier is, so change its address under the supplier's own details");
    if (d.getsPaid !== undefined && !o.pays) throw new Refused(403, PAYS);
    if (d.getsPaid && was.isMain) throw new Refused(422, "The main site is paid into the supplier's own account already");
    const wrong = await check(s, { ...d, ...(d.poTransmissionMethod === "CXML" && { cxmlEndpoint: d.cxmlEndpoint ?? (d.cxmlEndpoint === undefined ? was.cxmlEndpoint : null) }) });
    if (wrong) throw new Refused(422, wrong);
    return { was, d, now: Object.keys(d).length ? await tx.supplierSite.update({ where: { id: was.id }, data: d }) : was };
  });
  if (r.ok === false) return r;
  const { was, d, now } = r.value, changed = Object.keys(d);
  if (changed.length) {
    tellErp(s.id);
    await log(s, actor, { site: now.name, siteDone: "changed", fields: changed, ...(d.getsPaid !== undefined && { ownAccount: d.getsPaid }), ...Object.fromEntries((["name", "contactEmail", "cxmlEndpoint", "poTransmissionMethod"] as const).filter(k => changed.includes(k)).map(k => [k, { from: was[k], to: now[k] }])) });
    // Where its money goes changed, so what was cleared or held because of that is looked at again.
    if (d.getsPaid !== undefined) await rematchInvoicesForSupplier(s.id).catch(x => console.error("[sites] invoices not re-checked:", x));
    if (changed.includes("contactEmail") && now.takesOrders) await tell(s, now.name, now.contactEmail, was.contactEmail, actor.id).catch(x => console.error("[sites] supplier not told:", x));
  }
  return { ok: true as const, site: now };
}

/** Stops or restarts ordering from one site. The supplier and their other sites aren't touched. */
export async function standSite(o: { supplier: Who; actor: Actor; siteId: string; active: boolean; reason?: string }) {
  const reason = o.reason?.trim() ?? "";
  if (!o.active && reason.length < 3) return fail(422, "Please say why");
  const r = await changing(o.supplier.id, async (tx, sites) => {
    const was = sites.find(x => x.id === o.siteId);
    if (!was) throw new Refused(404, "This site isn't there any more. Reload the page");
    if (was.active === o.active) throw new Refused(409, `${was.name} ${o.active ? "is already in use" : "has already been stopped"}. Reload the page`);
    return tx.supplierSite.update({ where: { id: was.id }, data: { active: o.active, stoppedReason: o.active ? null : reason } });
  });
  if (r.ok === false) return r;
  tellErp(o.supplier.id);
  await log(o.supplier, o.actor, { site: r.value.name, siteDone: o.active ? "restarted" : "stopped", ...(reason && { reason }) });
  return { ok: true as const, site: r.value };
}

const USED = { select: { purchaseOrders: true, requisitionLines: true, invoices: true, catalogs: true, catalogItems: true, bankAccounts: { where: { status: { in: ["APPROVED", "REPLACED"] } } } } } satisfies Prisma.SupplierSiteCountOutputTypeDefaultArgs;
/** Takes away one that was added by mistake. One that has been ordered from stays, so its orders still say where they went. */
export async function removeSite(o: { supplier: Who; actor: Actor; siteId: string }) {
  const r = await changing(o.supplier.id, async tx => {
    const was = await tx.supplierSite.findFirst({ where: { id: o.siteId, supplierId: o.supplier.id }, include: { _count: USED } });
    if (!was) throw new Refused(404, "This site isn't there any more. Reload the page");
    if (was.isMain) throw new Refused(422, "The main site is the supplier itself, so it can't be removed");
    if (was._count.purchaseOrders + was._count.requisitionLines > 0) throw new Refused(422, `${was.name} has been ordered from, so it's kept for the record. Stop using it instead`);
    if (was._count.invoices + was._count.bankAccounts > 0) throw new Refused(422, `${was.name} has been paid, or has an approved account, so it's kept for the record. Stop using it instead`);
    if (was._count.catalogs + was._count.catalogItems > 0) throw new Refused(422, `${was.name} has something in the catalogs. Change that first, under Catalogs in Workspace settings`);
    await tx.supplierSite.delete({ where: { id: was.id } });
    // With no other site left, the supplier is simply one place again.
    const left = await tx.supplierSite.findMany({ where: { supplierId: o.supplier.id }, include: { _count: USED } });
    if (left.length === 1 && left[0].isMain) {
      if (left[0].name === MAIN && left[0]._count.purchaseOrders + left[0]._count.requisitionLines === 0) await tx.supplierSite.delete({ where: { id: left[0].id } });
      else await tx.supplierSite.update({ where: { id: left[0].id }, data: { active: true, takesOrders: true, stoppedReason: null } });
    }
    return was;
  });
  if (r.ok === false) return r;
  tellErp(o.supplier.id);
  await log(o.supplier, o.actor, { site: r.value.name, siteDone: "removed" });
  return { ok: true as const, site: r.value };
}

// ─── The onboarding form ─────────────────────────────────────────────────────

export const formSites = z.object({
  mainTakesOrders: z.boolean().default(true),
  sites: z.array(fields.pick({ name: true, takesOrders: true, shipsGoods: true, addressLine1: true, city: true, state: true, postalCode: true, country: true, contactName: true, contactEmail: true, contactPhone: true, taxId: true }).extend({ id: z.string().max(64).nullish(), getsPaid: z.boolean().default(false), /** The account it's paid into, when it has its own. */ bank: z.record(z.string(), z.string().max(200)).nullish() })).max(50, "List up to 50 sites here"),
});
/** Saves the whole list as the supplier gave it. Anything we keep about a site that the form doesn't ask for stays. */
export async function saveFormSites(supplier: Who, d: z.infer<typeof formSites>, by: { id: string; name: string } | null) {
  const banks: (Details | null)[] = [];
  for (const s of d.sites) {
    const wrong = await check(supplier, s), b = s.getsPaid ? readBank(s.bank) : null;
    if (wrong) return fail(422, wrong);
    if (b?.ok === false) return fail(422, `${s.name}: ${b.error}`);
    banks.push(b ? b.details : null);
  }
  const r = await changing(supplier.id, async (tx, sites) => {
    if ((await tx.supplier.findUniqueOrThrow({ where: { id: supplier.id }, select: { status: true } })).status !== "PENDING_APPROVAL") throw new Refused(409, "This supplier isn't in onboarding any more, so nothing was saved");
    const kept = new Set(d.sites.flatMap(s => (s.id ? [s.id] : []))), others = sites.filter(s => !s.isMain);
    if (d.sites.some(s => s.id && !others.some(x => x.id === s.id))) throw new Refused(409, "This list was changed by someone else just now. Reload the page and try again");
    await tx.supplierSite.deleteMany({ where: { supplierId: supplier.id, isMain: false, id: { notIn: [...kept] } } });
    if (d.sites.length === 0) { await tx.supplierSite.deleteMany({ where: { supplierId: supplier.id } }); return 0; }
    await withMain(tx, supplier, sites, { takesOrders: d.mainTakesOrders });
    await tx.supplierSite.updateMany({ where: { supplierId: supplier.id, isMain: true }, data: { takesOrders: d.mainTakesOrders } });
    // Old names step aside first, so two sites can swap theirs.
    for (const s of d.sites) if (s.id) await tx.supplierSite.update({ where: { id: s.id }, data: { name: `~${s.id}` } });
    for (const [i, { id, bank: _bank, ...s }] of d.sites.entries()) {
      const site = id ? await tx.supplierSite.update({ where: { id }, data: s }) : await tx.supplierSite.create({ data: { ...s, name: s.name!, organizationId: supplier.organizationId, supplierId: supplier.id } }), bank = banks[i];
      const [last] = await tx.siteBankAccount.findMany({ where: { siteId: site.id, status: { in: ["WAITING", "APPROVED"] } }, orderBy: { createdAt: "desc" }, take: 1 });
      if (bank && !(last && sameBank(last, bank))) await enterAccount(tx, { ...supplier, status: "PENDING_APPROVAL" }, site.id, bank, by);
      if (!bank) await tx.siteBankAccount.updateMany({ where: { siteId: site.id, status: "WAITING" }, data: { status: "WITHDRAWN", decidedAt: new Date(), reason: "Not paid into its own account after all" } });
    }
    return d.sites.length;
  });
  return r.ok === false ? r : { ok: true as const, count: r.value };
}

export { orderDetails };
