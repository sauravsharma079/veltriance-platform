import type { Organization } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { access, areaOfPage, AREAS, isBuyer, openAreas, recordOfPage, refusal, starters, type AreaKey, type Who } from "@/lib/assistant/areas";
import { contextOf, has, list, lower, narrow, quoted, some, suppliersIn, upper, type Ctx } from "@/lib/assistant/context";
import { asAnswer, guideFor, guideQuestions } from "@/lib/assistant/guide";
import { approvals, assessments, catalogs, contracts, documents, invoices, orders, receipts, requests, sourcing, spending, suppliers, today } from "@/lib/assistant/lists";
import { contractScope, describeRecord, requestScope } from "@/lib/assistant/records";
import { placeWithAi } from "@/lib/assistant/route-ai";
import { activity, agents, budgets, codes, connections, developer, lists, people, plan, policies, questions, rules, whoApproves } from "@/lib/assistant/settings";
import type { About, Found, Item, RecordKind } from "@/lib/assistant/types";
import { allSites, siteSpend, supplierSites } from "@/lib/assistant/sites";
import { AREA_OF, tellingWords, topicIn, understand, type Ask } from "@/lib/assistant/understand";
import { nameKey } from "@/lib/intake/supplier-match";
import { adminNames } from "@/lib/assistant/admins";

// Answers a question about anything on the platform, from what's on record, for the person asking. What they may hear is
// settled here and in each lookup, by the same rules as the pages. The words of the question never widen it.

export type { Found } from "@/lib/assistant/types";
export type Question = { text: string; path?: string; tab?: string | null; last?: About | null; before?: string[] };

const start = (text: string) => ({ label: "Start this request", href: `/intake?say=${encodeURIComponent(text.slice(0, 1500))}` });
const page = (k: AreaKey) => ({ label: AREAS[k].label, href: AREAS[k].href });

/** Only suggests what this person could get an answer to. Pure. */
export const fitting = (qs: string[], w: Who) => [...new Set(qs)].filter(q => { const a = understand(q); return !a.area || access(a.area, w) === "yes" || guideFor(a.area, q, w)?.q === q; });

const GROUPS: [string, AreaKey[]][] = [["Buying", ["intake", "requests", "approvals", "catalogs", "orders", "inventory", "spending", "analytics"]], ["Suppliers", ["suppliers", "onboarding", "risk", "tprm"]], ["Agreements", ["sourcing", "contracts"]], ["Paying", ["invoices"]], ["Controls", ["agents", "policies", "budgets"]], ["Settings", ["plan", "people", "rules", "questions", "lists", "codes", "connections", "activity", "developer"]]];
const NAME: Partial<Record<AreaKey, string>> = { intake: "raising a request", requests: "where requests are", approvals: "what's waiting for you", orders: "orders and deliveries", inventory: "receipts", spending: "what's been spent", analytics: "reports and charts", risk: "risk ratings", tprm: "risk assessments and problems", onboarding: "onboarding and documents", plan: "your plan and seats", people: "who has access", activity: "who changed what", developer: "API access" };
function help(c: Ctx, q: Question): Found {
  const mine = openAreas(c.who);
  return {
    text: "Ask me about anything you can open here. I look it up as it stands now, or explain how to do it.",
    facts: GROUPS.map(([g, ks]) => [g, upper(list(ks.filter(k => mine.includes(k)).map(k => NAME[k] ?? lower(AREAS[k].label))))] as [string, string]).filter(([, v]) => v),
    note: "I don't change anything myself. I take you to the place where you can.", links: [], next: fitting(starters(q.path ?? "", q.tab ?? null, c.who), c.who),
  };
}

function show(c: Ctx, a: Ask, text: string): Promise<Found> | Found {
  switch (a.area!) {
    case "today": return today(c);
    case "spending": return spending(c, a, text);
    case "analytics": { const g = guideFor("analytics", text, c.who); return g ? asAnswer(g, c.who) : { text: AREAS.analytics.what, links: [page("analytics")] }; }
    case "intake": { const g = guideFor("intake", text, c.who); return g ? asAnswer(g, c.who) : { text: AREAS.intake.what, links: [page("intake")] }; }
    case "requests": return requests(c, a);
    case "approvals": return approvals(c, text);
    case "catalogs": return catalogs(c, a, text);
    case "suppliers": case "risk": return suppliers(c, a);
    case "tprm": return assessments(c);
    case "onboarding": return /\b(documents?|certificates?|papers?|files?)\b/i.test(text) ? documents(c) : suppliers(c, a);
    case "sourcing": return sourcing(c, a);
    case "contracts": return contracts(c, a);
    case "orders": return orders(c, a);
    case "inventory": return receipts(c, a, text);
    case "invoices": return invoices(c, a);
    case "agents": return agents(c, a, text);
    case "policies": return policies(c);
    case "budgets": return budgets(c, a, text);
    case "rules": return rules(c, a, text);
    case "people": return people(c, a, text);
    case "questions": return questions(c, a);
    case "lists": return lists(c, a, text);
    case "codes": return codes(c, a);
    case "plan": return plan(c);
    case "connections": return connections(c, text);
    case "activity": return activity(c, a, text);
    case "developer": return developer(c);
  }
}

const everyone = (c: Ctx) => prisma.supplier.findMany({ where: { organizationId: c.org.id }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" }, take: 5000 });
const which = (rows: { id: string; name: string; code: string | null }[]): Found => ({ text: "Which one do you mean?", items: rows.slice(0, 6).map(s => ({ label: s.name, href: `/suppliers/${s.id}`, detail: s.code ?? undefined })), links: [], next: rows.slice(0, 3).map(s => `Tell me about ${s.name}`), about: { area: "suppliers" } });

async function buy(c: Ctx, text: string): Promise<Found> {
  const words = tellingWords(text).slice(0, 2), stock = { active: true, catalog: { organizationId: c.org.id, status: "ACTIVE" as const, type: "HOSTED" as const } };
  const f = words.length ? await narrow(words.slice(0, 1), ["name", "category"], n => prisma.catalogItem.count({ where: { AND: [stock, n] } })) : null;
  const a: Ask = { act: "show", area: "catalogs", mine: false, words: words.slice(0, 1), sure: true }, found = f ? await catalogs(c, a, text) : null;
  return { text: `I can write that up as a request. You'll see who approves it before anything is sent.${found?.items?.length ? " These are already in the catalogs:" : ""}`, items: found?.items?.slice(0, 3), links: [start(text)], next: fitting(["Who approves what I buy?", "What happens after I submit a request?"], c.who), about: { area: "intake" } };
}

/** "Onboard Nova Systems": what's on file if they are, or a form filled in with what was said. */
async function addSupplier(c: Ctx, text: string): Promise<Found> {
  const named = suppliersIn(text, await everyone(c));
  if (named.length === 1) { const s = await describeRecord(c, "supplier", { id: named[0].id }); if (s) return { ...s, text: `They're already on file. ${s.text}` }; }
  if (named.length > 1) return which(named);
  return { text: `I'll fill in what I can for you to check.${c.buyer ? "" : " Procurement approves them before anyone can order from them."}${has(c, "INTAKE_TO_PO") ? " If you want to buy from them straight away, name them in a request instead, and they're set up as part of it." : ""}`, links: [{ label: c.buyer ? "Add this supplier" : "Ask for this supplier", href: `/suppliers/new?say=${encodeURIComponent(text.slice(0, 1500))}` }], next: fitting(["How does supplier onboarding work?"], c.who), about: { area: "suppliers" } };
}

/** Looks for a name everywhere this person can look. Every word has to be there. */
async function search(c: Ctx, words: string[]): Promise<Found | null> {
  const can = (k: AreaKey) => access(k, c.who) === "yes", org = { organizationId: c.org.id }, all = <T>(fields: string[], f: (n: Record<string, unknown>) => T) => f({ AND: words.map(w => ({ OR: fields.map(x => x.split(".").reduceRight<unknown>((v, k) => ({ [k]: v }), { contains: w.length > 4 ? w.replace(/s$/, "") : w, mode: "insensitive" })) })) });
  const scope = can("requests") ? await requestScope(c) : null, buyer = isBuyer(c.me.role);
  const [sup, req, inv, con, rfx, cat] = await Promise.all([
    all(["name", "code", "category"], n => prisma.supplier.findMany({ where: { AND: [org, n] }, take: 4, select: { id: true, name: true, category: true } })),
    scope ? all(["title", "description", "requestor.name"], n => prisma.requisition.findMany({ where: { AND: [scope, n] }, orderBy: { createdAt: "desc" }, take: 4, select: { id: true, title: true, requisitionNumber: true } })) : [],
    can("invoices") ? all(["invoiceNumber"], n => prisma.invoice.findMany({ where: { AND: [org, n] }, take: 3, select: { id: true, invoiceNumber: true, supplier: { select: { name: true } } } })) : [],
    can("contracts") ? all(["title"], n => prisma.contract.findMany({ where: { AND: [contractScope(c), n] }, take: 3, select: { id: true, title: true, contractNumber: true } })) : [],
    can("sourcing") ? all(["title"], n => prisma.sourcingEvent.findMany({ where: { AND: [org, n] }, take: 3, select: { id: true, title: true, eventNumber: true } })) : [],
    can("catalogs") ? all(["name", "sku"], n => prisma.catalogItem.count({ where: { AND: [{ active: true, catalog: { ...org, status: "ACTIVE", type: "HOSTED" } }, n] } })) : 0,
  ]);
  const hits: (Item & { kind: RecordKind; id: string })[] = [
    ...sup.map(s => ({ kind: "supplier" as const, id: s.id, label: s.name, detail: ["Supplier", s.category].filter(Boolean).join(", "), href: `/suppliers/${s.id}` })), ...req.map(r => ({ kind: "request" as const, id: r.id, label: r.title, detail: `Request ${r.requisitionNumber}`, href: `/requisitions/${r.id}` })),
    ...con.map(k => ({ kind: "contract" as const, id: k.id, label: k.title, detail: `Contract ${k.contractNumber}`, href: `/contracts/${k.id}` })), ...rfx.map(e => ({ kind: "sourcing" as const, id: e.id, label: e.title, detail: `Request for quotes ${e.eventNumber}`, href: `/sourcing/${e.id}` })), ...inv.map(i => ({ kind: "invoice" as const, id: i.id, label: i.invoiceNumber, detail: `Invoice from ${i.supplier.name}`, href: `/invoices/${i.id}` })),
  ];
  const shop = cat ? { label: `${some(cat, "catalog item")}`, href: "/catalogs" } : null;
  if (hits.length === 1 && !shop) return describeRecord(c, hits[0].kind, { id: hits[0].id });
  if (hits.length === 0) return shop ? catalogs(c, { act: "show", area: "catalogs", mine: false, words, sure: true }, "") : null;
  return { text: `This is what I found for ${quoted(words)}.`, items: hits.slice(0, 7).map(({ kind: _k, id: _i, ...h }) => h), links: shop ? [shop] : [], next: buyer && sup.length === 1 ? fitting([`Orders from ${sup[0].name}`], c.who) : [] };
}

/** The answer once it's known what's being asked; null when there's nothing to say to it. */
async function resolve(c: Ctx, a: Ask, q: Question): Promise<Found | null> {
  const t = q.text.toLowerCase().replace(/[’]/g, "'");
  if (a.act === "help") return help(c, q);
  // Without the module, "risk assessment" still means the rating they do have.
  if (a.area === "tprm" && access("tprm", c.who) !== "yes" && /\b(risk|assess)/.test(t)) a = { ...a, area: "risk" };
  if (a.act === "buy") return access("intake", c.who) === "yes" ? buy(c, q.text) : { text: refusal("intake", c.who), links: [] };
  if (a.ref) return (await describeRecord(c, a.ref.kind, { number: a.ref.number })) ?? { text: `I can't find ${a.ref.number}, or you don't have access to it.`, links: [], next: fitting(["Where are my requests?", "What can you help with?"], c.who) };
  // Where suppliers work from and are paid. "Which site does an order go to?" is how it works, unless someone names a supplier.
  const topic = topicIn(t);
  if (topic && a.act !== "how" && (a.area === "suppliers" || a.area === "onboarding" || a.area === "spending" || !a.area)) {
    const g = guideFor(null, q.text, c.who);
    if (g) return asAnswer(g, c.who);
    const named = a.record?.kind === "supplier" ? [] : suppliersIn(q.text, await everyone(c)), one = a.record?.kind === "supplier" ? a.record.id : named.length === 1 ? named[0].id : null;
    if (a.area !== "spending") return named.length > 1 ? which(named) : one ? await supplierSites(c, one, topic, q.text) : allSites(c, a.words, topic, q.text);
    if (access("spending", c.who) === "yes" && topic === "sites") { if (named.length > 1) return which(named); return one ? await siteSpend(c, one) : { ...(await allSites(c, [], "sites", "")), text: "Name a supplier, and I'll split what was spent with them by site. These have more than one:" }; }
  }
  // "What have we ordered from them?" keeps the supplier but isn't about them.
  if (a.record && (a.area === null || AREA_OF[a.record.kind] === a.area || (a.record.kind === "supplier" && (a.area === "onboarding" || a.area === "risk" || a.area === "tprm")))) return (await describeRecord(c, a.record.kind, { id: a.record.id }, a.area ?? undefined)) ?? { text: "I can't find that, or you don't have access to it.", links: [], next: fitting(["What can you help with?"], c.who) };

  const supplierish = a.area === "suppliers" || a.area === "onboarding" || a.area === "risk" || a.area === "tprm";
  if (/\b(add|new|onboard|invite|register|set ?up)\b/.test(t) && !/^\s*(how|what|can|where|which)\b/.test(t) && (supplierish || !a.area) && !topic && a.words.length > 0 && a.act === "how" && !/\b(documents?|certificates?|link)\b/.test(t)) return addSupplier(c, q.text);
  if (a.act !== "how" && (supplierish || !a.area || ["orders", "inventory", "invoices", "contracts", "requests", "spending"].includes(a.area)) && (a.words.length > 0 || supplierish)) {
    const named = suppliersIn(q.text, await everyone(c)), whole = named.filter(s => ` ${nameKey(q.text)} `.includes(` ${nameKey(s.name)} `));
    if (supplierish || !a.area) { if (named.length > 1) return which(named); if (named.length === 1) return describeRecord(c, "supplier", { id: named[0].id }, a.area ?? undefined); }
    else if (whole.length === 1) a = { ...a, record: { kind: "supplier", id: whole[0].id }, words: [] };
  }
  if (!a.area) return null;
  if (a.area === "rules" && has(c, "INTAKE_TO_PO")) { const chain = await whoApproves(c, q.text); if (chain) return chain; }

  const door = access(a.area, c.who);
  if (door !== "yes") {
    if (a.area === "today") return help(c, q);
    const g = guideFor(a.area, q.text, c.who);
    if (g && (a.act === "how" || g.area === "rules")) return asAnswer(g, c.who);
    const about = door === "role" && a.area === "rules" ? guideFor("rules", "who approves what i buy?", c.who) : null;
    return about ? asAnswer(about, c.who) : { text: `${a.act === "explain" ? `${AREAS[a.area].what} ` : ""}${refusal(a.area, c.who, door === "role" ? await adminNames(c.org.id) : [])}`, links: [], next: fitting(["What can you help with?"], c.who) };
  }
  if (a.act === "how") {
    const g = guideFor(a.area, q.text, c.who);
    return g ? asAnswer(g, c.who) : a.sure ? { text: `I don't have steps for exactly that. ${AREAS[a.area].what}`, links: [page(a.area)], next: guideQuestions(a.area, c.who).slice(0, 4), about: { area: a.area } } : null;
  }
  const g = a.area === "approvals" || a.act === "explain" || /^\s*(what|who)\b/.test(t) ? guideFor(a.area, q.text, c.who) : null, same = g?.q.toLowerCase() === t.trim();
  if (g && a.area !== "approvals" && (same || (a.act === "explain" && guideQuestions(a.area, c.who).length > 1))) return asAnswer(g, c.who);
  const found = await show(c, a, q.text);
  // Who is covering at the moment, and how to change it.
  if (a.area === "approvals" && same) return { ...found, steps: g!.steps, note: g!.note, next: ["What's waiting for me?"] };
  return a.act === "explain" && !found.text.startsWith(AREAS[a.area].what) ? { ...found, text: `${AREAS[a.area].what} ${found.text}`, next: [...guideQuestions(a.area, c.who).slice(0, 3), ...(found.next ?? [])] } : found;
}

export async function answer(org: Organization, me: { id: string; role: string }, q: Question): Promise<Found> {
  const c = contextOf(org, me), path = q.path ?? "", on = areaOfPage(path, q.tab), a = understand(q.text, { page: recordOfPage(path), last: q.last });
  const done = (f: Found): Found => ({ ...f, links: f.links.filter(l => l.href !== path), next: fitting(f.next ?? [], c.who).filter(x => x.toLowerCase() !== q.text.trim().toLowerCase()).slice(0, 4) });
  if (a.act === "hello") return done({ text: "Hello. What would you like to know?", links: [], next: starters(path, q.tab ?? null, c.who) });
  if (a.act === "thanks") return { text: "You're welcome.", links: [] };
  const first = await resolve(c, a, q);
  if (first) return done(first);
  if (a.words.length && a.act !== "how") { const s = await search(c, a.words); if (s) return done(s); }
  const placed = await placeWithAi(q.text, c.who, on, q.before ?? []);
  if (placed && placed !== "off-topic") { const s = await resolve(c, placed, q); if (s) return done(s); }
  const h = help(c, q);
  return done({ ...h, text: placed === "off-topic" ? "I can only help with what's in this workspace." : a.words.length && a.act !== "how" ? `I couldn't find anything for ${quoted(a.words)}. This is what I can help with:` : "I'm not sure what you mean. This is what I can help with:", links: a.words.length && placed !== "off-topic" && access("intake", c.who) === "yes" ? [{ ...start(q.text), label: "Ask to buy this" }] : [] });
}
