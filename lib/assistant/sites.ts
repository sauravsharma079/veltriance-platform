import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { has, list, narrow, quoted, some, type Ctx } from "@/lib/assistant/context";
import type { Found, Item } from "@/lib/assistant/types";
import type { Topic } from "@/lib/assistant/understand";
import { money } from "@/lib/format";
import { nameKey } from "@/lib/intake/supplier-match";
import { payBook } from "@/lib/payee";
import { holdText } from "@/lib/site-bank";
import { ordering, placeText, purpose, withSite } from "@/lib/supplier-sites";
import { HOME, atHome } from "@/lib/supplier-sites-server";
import { addSums, spendBySite, supplierSight } from "@/lib/supplier-table";

// The places one supplier works from, and where their money goes. Everyone can hear about the places, as on the supplier's
// own page. Accounts are for the people who pay, by their last four digits only.

const SHOWN = 8;
const NOT_YOURS = "Where suppliers are paid is only shown to Procurement and Admins.";
const page = (id: string) => `/dashboard/suppliers/${id}#sites`;
const WAITING = { status: "WAITING" as const, site: { supplier: { status: "ACTIVE" as const } } };

/** One supplier's sites, or where they're paid. Null when the supplier isn't there for this person. */
export async function supplierSites(c: Ctx, supplierId: string, topic: Topic, text = ""): Promise<Found | null> {
  const s = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId: c.org.id }, select: { id: true, name: true, status: true, ...HOME, sites: { orderBy: [{ isMain: "desc" }, { active: "desc" }, { name: "asc" }] } } });
  if (!s) return null;
  const about = { area: "suppliers" as const, record: { kind: "supplier" as const, id: s.id } }, open = { label: s.sites.length > 1 ? `Open their sites` : `Open ${s.name}`, href: page(s.id) };
  if (topic === "account" && !c.buyer) return { text: NOT_YOURS, links: [open], next: ["Which sites do they have?"], about };
  const sites = s.sites.map(x => atHome(x, s)), several = sites.length > 1;
  // The supplier's own name can hold a site's: "Pune Steel" isn't about the Pune plant.
  const said = ` ${nameKey(text)} `.replace(` ${nameKey(s.name)} `, "  "), named = sites.filter(x => said.includes(` ${nameKey(x.name)} `)), some1 = named.length === 1 ? named[0] : null, shown = (named.length ? named : sites).slice(0, SHOWN), more = (named.length ? named : sites).length - shown.length, rest = more > 0 ? `And ${some(more, "more site")}.` : undefined;
  if (topic === "account") {
    const book = await payBook(s.id), own = book.to(null), home = own.kind === "account" ? own.account.text : null, next = ["How do I change a supplier's bank account?", ...(several ? ["How do I give a site its own bank account?", "Which sites do they have?"] : [])];
    const into = (id: string) => { const to = book.to(id); return to.kind === "hold" ? { text: `${holdText(to)} Its invoices are on hold.`, held: true } : to.kind === "none" ? { text: "The supplier's own account, which isn't on file here", held: false } : { text: `${to.account.text}${to.site ? ", its own account" : ", the supplier's own account"}${to.waiting ? ". A new one is waiting for approval" : ""}`, held: false }; };
    if (some1) { const to = book.to(some1.id); return { text: to.kind === "hold" ? `Nowhere yet. ${holdText(to)} Its invoices are on hold until one is approved.` : to.kind === "none" ? `${some1.name} is paid into the supplier's own account, which isn't on file here.` : `${withSite(s.name, some1)} is paid into ${to.site ? "its own account" : "the supplier's own account"}: ${to.account.text}.${to.waiting ? " Someone has entered a new one. Until it's approved, this is still the one to pay." : ""}`, links: [open], next, about }; }
    const theirs = book.sites.filter(x => x.getsPaid && !x.isMain).length, held = book.sites.filter(x => book.to(x.id).kind === "hold").length, first = home ? `${s.name} is paid into ${home}.` : `${s.name}'s own account isn't on file here.`;
    return {
      text: `${first}${theirs ? ` ${some(theirs, "site")} ${theirs === 1 ? "has" : "have"} an account of ${theirs === 1 ? "its" : "their"} own${held ? `, and ${held === theirs ? (held === 1 ? "it's" : "they're") : `${held} of them ${held === 1 ? "is" : "are"}`} on hold until one is approved` : ""}.` : several ? " That's for all of their sites." : ""}`,
      items: theirs ? shown.map((x): Item => { const to = into(x.id); return { label: x.name, detail: to.text, status: to.held ? { label: "On hold", tone: "waiting" } : undefined }; }) : undefined,
      note: [rest, "Only the last four digits are shown here. All of it is on the supplier's page."].filter(Boolean).join(" "), links: [open], next, about,
    };
  }
  if (!several) return { text: `${s.name} works from one place${placeText(s) ? `: ${placeText(s)}` : ""}. All of its orders go there.`, links: [open], next: c.buyer ? ["How do I add a site to a supplier?"] : [], about };
  const spent = supplierSight(c.org, c.me.role).spend ? await spendBySite(c.org.id, s.id) : null, takes = ordering(sites), closed = sites.filter(x => !x.active).length;
  return {
    text: some1 ? `${withSite(s.name, some1)}:` : `${s.name} has ${some(sites.length, "site")}. ${takes.length === sites.length ? "Orders can go to any of them" : takes.length === 1 ? `Orders go to ${takes[0].name}` : `Orders can go to ${takes.length} of them`}${closed ? `, and ${closed} ${closed === 1 ? "isn't" : "aren't"} in use any more` : ""}.`,
    items: shown.map((x): Item => ({ label: x.name, detail: [purpose(x), placeText(x)].filter(Boolean).join(". "), value: spent?.get(x.id)?.map(v => money(v.amount, v.currency)).join(" + "), status: x.active ? undefined : { label: "Not in use", tone: "quiet" } })),
    note: [rest, spent?.size ? "The amounts are what was ordered from each." : ""].filter(Boolean).join(" ") || undefined, links: [open],
    next: ["Which site does an order go to?", ...(c.buyer ? ["Where are they paid?"] : []), ...(spent?.size ? ["What have we spent with them by site?"] : [])], about,
  };
}

/** What was ordered from each of a supplier's sites. */
export async function siteSpend(c: Ctx, supplierId: string): Promise<Found | null> {
  const s = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId: c.org.id }, select: { id: true, name: true, sites: { select: { id: true, name: true } } } });
  if (!s) return null;
  const about = { area: "spending" as const, record: { kind: "supplier" as const, id: s.id } }, open = { label: "Open their sites", href: page(s.id) };
  // The same as on the supplier's page: someone who only sees their own orders would take a part for the whole.
  if (!supplierSight(c.org, c.me.role).spend) return { text: "What's been spent with a supplier is shown to Procurement, approvers and Admins.", links: [open], next: ["Which sites do they have?"], about };
  const by = await spendBySite(c.org.id, s.id), all = addSums([...by.values()].flat()), total = list(all.map(v => money(v.amount, v.currency)));
  if (!all.length) return { text: `Nothing has been ordered from ${s.name} yet.`, links: [open], about };
  if (s.sites.length < 2) return { text: `${s.name} works from one place, so all of it is together: ${total}.`, links: [open], about };
  const rows = [...by].map(([id, v]) => ({ id, name: s.sites.find(x => x.id === id)?.name ?? "No site named", v })).sort((a, b) => Number(!a.id) - Number(!b.id) || b.v[0].amount - a.v[0].amount);
  return {
    text: `Orders worth ${total} have been placed with ${s.name} in all.`, links: [open], about, next: ["Which sites do they have?", "What did we spend by category?"],
    items: rows.slice(0, SHOWN).map((r): Item => ({ label: r.name, value: `${r.v.map(v => money(v.amount, v.currency)).join(" + ")}${all.length === 1 ? `, ${Math.round((r.v[0].amount / all[0].amount) * 100) || "under 1"}%` : ""}` })),
    note: by.has(null) ? "\"No site named\" is mostly from before this supplier had sites." : undefined,
  };
}

/** When no supplier is named: the one a site's name points to, otherwise what there is to know about all of them. */
export async function allSites(c: Ctx, words: string[], topic: Topic, text: string): Promise<Found> {
  const org = { organizationId: c.org.id }, about = { area: "suppliers" as const }, suppliers = { label: "Suppliers", href: "/dashboard/suppliers" };
  if (topic === "account" && !c.buyer) return { text: NOT_YOURS, links: [suppliers], about };
  const f = await narrow(words, ["name", "code", "city", "supplier.name"], n => prisma.supplierSite.count({ where: { AND: [org, n] } })) as Prisma.SupplierSiteWhereInput | null;
  if (f) {
    const hits = await prisma.supplierSite.findMany({ where: { AND: [org, f] }, orderBy: [{ active: "desc" }, { name: "asc" }], take: 50, select: { name: true, active: true, city: true, state: true, postalCode: true, country: true, takesOrders: true, shipsGoods: true, getsPaid: true, supplierId: true, supplier: { select: { name: true } } } }), ids = [...new Set(hits.map(h => h.supplierId))];
    if (ids.length === 1) { const one = await supplierSites(c, ids[0], topic, hits.length === 1 ? `${text} ${hits[0].name}` : text); if (one) return one; }
    return { text: `${some(hits.length, "site")} ${hits.length === 1 ? "matches" : "match"} ${quoted(words)}.`, items: hits.slice(0, SHOWN).map((h): Item => ({ label: withSite(h.supplier.name, h), href: page(h.supplierId), detail: [purpose(h), placeText(h)].filter(Boolean).join(". "), status: h.active ? undefined : { label: "Not in use", tone: "quiet" } })), links: [], about };
  }
  const missed = words.length ? `I can't find a supplier or a site for ${quoted(words)}. ` : "";
  if (topic === "account") {
    const [rows, bare] = await Promise.all([
      prisma.siteBankAccount.findMany({ where: { ...org, ...WAITING }, orderBy: { createdAt: "asc" }, take: 50, select: { enteredById: true, enteredByName: true, supplierId: true, site: { select: { name: true, supplier: { select: { name: true } } } } } }),
      prisma.supplierSite.findMany({ where: { ...org, active: true, isMain: false, getsPaid: true, supplier: { status: "ACTIVE" }, bankAccounts: { none: { status: { in: ["WAITING", "APPROVED"] } } } }, orderBy: { name: "asc" }, take: 50, select: { name: true, supplierId: true, supplier: { select: { name: true } } } }),
    ]), items: Item[] = [...rows.map((r): Item => ({ label: withSite(r.site.supplier.name, r.site), href: page(r.supplierId), detail: `Entered by ${r.enteredById === c.me.id ? "you, so a colleague has to approve it" : r.enteredByName ?? "the supplier"}`, status: { label: "To approve", tone: "waiting" } })), ...bare.map((b): Item => ({ label: withSite(b.supplier.name, b), href: page(b.supplierId), detail: "No account has been entered, so its invoices are on hold", status: { label: "No account", tone: "waiting" } }))];
    return { text: `${missed}${rows.length ? `${some(rows.length, "bank account")} for suppliers' sites ${rows.length === 1 ? "is" : "are"} waiting for approval` : "No bank account for a supplier's site is waiting for approval"}${bare.length ? `, and ${some(bare.length, "site")} ${bare.length === 1 ? "has" : "have"} none yet` : ""}.`, items: items.slice(0, SHOWN), note: items.length > SHOWN ? `And ${items.length - SHOWN} more.` : "Name a supplier, and I'll tell you where they're paid.", links: [suppliers], next: ["How do I approve a site's bank account?", "How do I give a site its own bank account?"], about };
  }
  const by = await prisma.supplierSite.groupBy({ by: ["supplierId"], where: org, _count: true, having: { supplierId: { _count: { gt: 1 } } }, orderBy: { _count: { supplierId: "desc" } } }), names = await prisma.supplier.findMany({ where: { ...org, id: { in: by.slice(0, SHOWN).map(b => b.supplierId) } }, select: { id: true, name: true } });
  return { text: `${missed}${by.length ? `${some(by.length, "supplier")} ${by.length === 1 ? "works" : "work"} from more than one place.${by.length > 1 ? " Name one to hear about its sites." : ""}` : "Every supplier works from one place so far."}`, items: by.slice(0, SHOWN).map((b): Item => ({ label: names.find(n => n.id === b.supplierId)?.name ?? "", href: page(b.supplierId), value: some(b._count, "site") })), links: [suppliers], next: [...(c.buyer ? ["How do I add a site to a supplier?"] : []), ...(has(c, "INTAKE_TO_PO") ? ["Which site does an order go to?"] : [])], about };
}
