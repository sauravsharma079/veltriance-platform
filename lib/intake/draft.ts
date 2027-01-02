import { needsReason } from "@/lib/default-route";
import type { Answers, Question } from "@/lib/intake/answers";
import { findCode, isCentre, likelyCodes, mustCode, plainLabel, suggested, workOut, type CodeChart, type Codes, type Coding, type WorkedOut } from "@/lib/account-codes";
import { isPast, lastDay, parsePeriod, parseRequiredDate } from "@/lib/date-phrase";
import { day } from "@/lib/format";
import { chargeFor, endFrom } from "@/lib/lines";

// A request while it's being talked through: what's known, what to ask next, and how an answer changes it.
// No database and no AI, so the same rules hold whether a message was understood by a model or by a pattern.

export type DraftLine = { description: string; quantity: number | null; unit: string | null; unitPrice: number | null; service: boolean; fixed: boolean; sku?: string | null;
  /** When this one comes from someone else than the rest. A name without an id is someone new. */
  supplierId?: string | null; supplierName?: string | null; supplierEmail?: string | null;
  /** The supplier's site, when what was picked from the catalogue comes from one. */
  siteId?: string | null;
  /** For a service: the days it runs from and to, and what it includes. */
  startDate?: string | null; endDate?: string | null; scope?: string | null };
export type SupplierChoice = { kind: "file"; id: string; name: string; pending: boolean } | { kind: "new"; name: string; email: string | null } | { kind: "find" };
export type Draft = {
  title: string | null; category: string | null; currency: string; priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  lines: DraftLine[]; supplier: SupplierChoice | null;
  /** A name that could be more than one supplier on file. */
  unclear: { name: string; options: { id: string; name: string }[]; /** The one item it's about. Without a name, someone asked to choose. */ line?: number } | null;
  requiredDate: string | null; deliveryLocation: string | null; costCenter: string | null; reason: string | null;
  /** Only asked when it decides something and the person's own record doesn't say. */ department?: string | null;
  answers: Answers; skipped: string[];
  /** The account code, as far as someone chose it. The rest follows the cost centre and category. */
  chart?: string | null; codes?: Codes;
};
export const emptyDraft = (currency: string, costCenter: string | null = null): Draft => ({ title: null, category: null, currency, priority: "MEDIUM", lines: [], supplier: null, unclear: null, requiredDate: null, deliveryLocation: null, costCenter, reason: null, answers: {}, skipped: [] });

export type Option = { label: string; value: string; detail?: string };
export type Ask = { field: string; text: string; options: Option[]; placeholder?: string; /** The words on the button for not answering. */ skip?: string };
export type Facts = {
  categories: string[]; addresses: string[]; costCenters: string[]; questions: Question[];
  catalog: Record<number, Option[]>; suppliers: Option[];
  /** Given when a rule or budget goes by department, and we don't know which one this is for. */ departments?: string[];
  charts?: CodeChart[]; /** What this category was last booked to. */ usual?: Coding | null;
};

const of = (d: Draft, i: number) => (d.lines.length > 1 ? ` of "${d.lines[i].description}"` : "");
const forLine = (d: Draft, i: number) => (d.lines.length > 1 ? ` for "${d.lines[i].description}"` : "");
/** Named by someone for this item alone. */
export const ownSupplier = (l: DraftLine) => !!(l.supplierId || l.supplierName);
export const NO_SUPPLIER = { supplierId: null, supplierName: null, supplierEmail: null, siteId: null };
const iso = (x: Date) => x.toISOString().slice(0, 10);
const goodsIn = (d: Draft) => d.lines.some(l => !l.service);
/** "the training", or "the training and the installation", for a question about more than one. */
const work = (d: Draft, which: DraftLine[]) => (d.lines.length === 1 ? "the work" : which.length > 3 ? "the services" : which.map(l => `"${l.description}"`).join(" and "));
const asOptions = (list: string[]): Option[] => list.map(x => ({ label: x, value: x }));

export const codeOf = (d: Draft, f: Pick<Facts, "charts" | "usual">): WorkedOut => workOut(f.charts ?? [], { ask: true, chartId: d.chart, codes: d.codes, costCentre: d.costCenter, category: d.category, currency: d.currency });
/** Enough to choose from without filling the screen. The rest are found by typing. */
const SHOWN = 12;
const optionsFor = (d: Draft, options: { code: string; label: string }[]): Option[] => likelyCodes(options, `${d.category ?? ""} ${d.lines.map(l => l.description).join(" ")}`, SHOWN).map(o => ({ label: plainLabel(o), value: o.code, detail: o.code }));

/** What's still missing from the account code: first which chart of accounts, then a code for each part of it. */
function askCode(d: Draft, f: Facts): Ask | null {
  const charts = f.charts ?? [];
  if (!charts.length) return null;
  const w = codeOf(d, f);
  if (!w.chart) return d.skipped.includes("chart") ? null : { field: "chart", text: "Which chart of accounts does this belong to?", options: charts.map(c => ({ label: c.name, value: c.id, detail: c.code })), ...(!mustCode(charts) && { skip: "Leave it out" }) };
  // What could be left out is still asked when it says who pays or what it's booked to, and when someone wants to change it.
  const p = w.chart.parts.find(x => w.open.includes(x) || (x.options.length > 0 && !w.codes[String(x.position)] && !d.skipped.includes(`code:${x.position}`) && (x.kind === "account" || isCentre(x) || d.codes?.[String(x.position)] === "")));
  if (!p) return null;
  const many = p.options.length > SHOWN, usual = suggested(w.chart, p, { usual: f.usual, category: d.category }), first = usual ? p.options.find(o => o.code === usual) : undefined;
  return {
    field: `code:${p.position}`, text: `${p.kind === "centre" ? "Which cost centre pays for it?" : p.kind === "account" ? "Which account should it be booked to?" : `Which ${p.name.toLowerCase()} is it for?`}${many ? " These are the likeliest. You can also type a name or code." : ""}`,
    options: [...(first ? [{ label: plainLabel(first), value: first.code, detail: `${first.code}, usual for ${d.category}` }] : []), ...optionsFor(d, p.options.filter(o => o !== first)).slice(0, first ? SHOWN - 1 : SHOWN)], placeholder: many ? "Name or code" : undefined, ...(!p.needed && { skip: "Leave it out" }),
  };
}

/** "Book it to account 5200" names a code. A bare number could be a price, so it has to say what it's about. */
export function saysCode(d: Draft, message: string, f: Facts): Draft | null {
  const known = codeOf(d, f), w = known.chart || f.charts?.length !== 1 ? known : codeOf({ ...d, chart: f.charts[0].id }, f);
  if (!w.chart || !/\b(account|gl|ledger|code|book|charge|cost cent(re|er)|project)\b/i.test(message)) return null;
  const tokens = message.split(/[\s,;()"']+/).map(t => t.replace(/[.?!]+$/, "").toLowerCase()), codes: Codes = {};
  let costCenter = d.costCenter;
  for (const p of w.chart.parts) {
    const hit = p.options.find(o => /\d/.test(o.code) && o.code.length >= 3 && tokens.includes(o.code.toLowerCase()));
    if (hit && p.kind === "centre" && f.costCenters.includes(hit.label)) costCenter = hit.label; else if (hit) codes[String(p.position)] = hit.code;
  }
  return Object.keys(codes).length || costCenter !== d.costCenter ? { ...d, costCenter, chart: w.chart.id, ...(Object.keys(codes).length && { codes: { ...d.codes, ...codes } }) } : null;
}

/** Procurement asks suppliers to quote on this work, and they can't without knowing what it includes. */
export const scopeNeeded = (d: Draft, i: number): boolean => !!d.lines[i]?.service && !ownSupplier(d.lines[i]) && d.supplier?.kind === "find";

/** The one thing to ask next, or null when there's enough to submit. Only asks what can't be worked out. */
export function nextAsk(d: Draft, f: Facts): Ask | null {
  const skipped = (k: string) => d.skipped.includes(k);
  if (d.lines.length === 0) return { field: "what", text: "What do you need?", options: [], placeholder: "10 laptops for the design team, about 60,000 each" };
  for (let i = 0; i < d.lines.length; i++) if (d.lines[i].quantity == null && !d.lines[i].fixed) return { field: `quantity:${i}`, text: d.lines[i].service ? `How much${of(d, i)} do you need? Say a number of hours, days or months, or that it's one fixed price.` : `How many${of(d, i)} do you need?`, options: d.lines[i].service ? [{ label: "One fixed price", value: "fixed" }] : [], placeholder: "A number" };
  if (!d.category) return { field: "category", text: "Which category does this belong to?", options: asOptions(f.categories), placeholder: "Category" };
  for (let i = 0; i < d.lines.length; i++) {
    const l = d.lines[i];
    if (l.unitPrice != null) continue;
    if (f.catalog[i]?.length && !skipped(`catalog:${i}`)) return { field: `catalog:${i}`, text: `Your catalogue has ${f.catalog[i].length > 1 ? "these" : "this"}${forLine(d, i)}. Is ${f.catalog[i].length > 1 ? "one of them" : "it"} right?`, options: f.catalog[i], skip: "Something else" };
    if (!skipped(`price:${i}`)) return { field: `price:${i}`, text: l.fixed ? `What's the total price${forLine(d, i)}? A rough figure is fine.` : `About how much is one${forLine(d, i)}? A rough figure is fine.`, options: [], placeholder: `Amount in ${d.currency}`, skip: "I don't know" };
  }
  if (d.unclear?.line !== undefined && d.lines[d.unclear.line]) {
    const { name, options, line: i } = d.unclear, same = d.supplier || d.lines.length > 1 ? { skip: "Same as the rest" } : {};
    return name ? { field: `lineSupplier:${i}`, text: `Which "${name}" do you mean for "${d.lines[i].description}"?`, options: [...options.map(o => ({ label: o.name, value: o.id })), { label: `Neither. ${name} is new`, value: "new" }], ...same }
      : { field: `lineSupplier:${i}`, text: `Who should "${d.lines[i].description}" come from? It can be someone new.`, options: f.suppliers, placeholder: "Supplier's name", ...same };
  }
  if (d.unclear) return { field: "supplier", text: `Which "${d.unclear.name}" do you mean?`, options: [...d.unclear.options.map(o => ({ label: o.name, value: o.id })), { label: `Neither. ${d.unclear.name} is new`, value: "new" }] };
  if (!d.supplier && d.lines.some(l => !ownSupplier(l))) return { field: "supplier", text: d.lines.some(ownSupplier) ? "Who should the rest come from? Name anyone, even if we haven't bought from them before." : "Who should it come from? Name anyone, even if we haven't bought from them before.", options: f.suppliers, placeholder: "Supplier's name", skip: "Find one for me" };
  if (d.supplier?.kind === "new" && !d.supplier.email && !skipped("supplierEmail")) return { field: "supplierEmail", text: `${d.supplier.name} is new, so they need to be set up as a supplier first. What's their email address?`, options: [], placeholder: "sales@example.com", skip: "I don't have it" };
  for (let i = 0; i < d.lines.length; i++) { const l = d.lines[i]; if (l.supplierName && !l.supplierId && !l.supplierEmail && !skipped(`lineEmail:${i}`)) return { field: `lineEmail:${i}`, text: `${l.supplierName} is new, so they need to be set up as a supplier first. What's their email address?`, options: [], placeholder: "sales@example.com", skip: "I don't have it" }; }
  if (!d.deliveryLocation && !skipped("delivery") && goodsIn(d)) return { field: "delivery", text: "Where should it be delivered?", options: asOptions(f.addresses), placeholder: "Address", skip: "Not sure yet" };
  if (goodsIn(d) && !d.requiredDate && !skipped("date")) return { field: "date", text: d.lines.some(l => l.service) ? "When do you need the goods by?" : "When do you need it by?", options: [{ label: "Next week", value: "next week" }, { label: "In 2 weeks", value: "in 2 weeks" }, { label: "Next month", value: "next month" }], placeholder: "15 March, next Friday…", skip: "No fixed date" };
  // A service runs from one day to another. "Training by 15 March" has said enough.
  const undated = d.lines.filter(l => l.service && !l.startDate && !l.endDate), begun = d.lines.filter(l => l.service && l.startDate && !l.endDate);
  if (undated.length && !skipped("start") && !(d.requiredDate && !goodsIn(d))) return { field: "start", text: `When should ${work(d, undated)} start? You can say how long it's for too, like "1 March for 6 months".`, options: [{ label: "Next week", value: "next week" }, { label: "Start of next month", value: "next month" }], placeholder: "1 March, 1 March to 31 August…", skip: "No fixed date" };
  if (begun.length && !skipped("end")) return { field: "end", text: `When does ${work(d, begun)} finish? A date or a length of time is fine.`, options: ["1 month", "3 months", "6 months", "12 months"].map(x => ({ label: x, value: x })), placeholder: "31 August, 2 weeks…", skip: "Not sure yet" };
  // A fixed price only means something next to what it buys.
  for (let i = 0; i < d.lines.length; i++) if (scopeNeeded(d, i) && !d.lines[i].scope) return { field: `scope:${i}`, text: `What does the work${forLine(d, i)} include? Suppliers quote on exactly this, so say what they should do and what you need at the end.`, options: [], placeholder: "What they do, and what you get at the end" };
  for (let i = 0; i < d.lines.length; i++) if (d.lines[i].service && d.lines[i].fixed && !d.lines[i].scope && !skipped(`scope:${i}`)) return { field: `scope:${i}`, text: `What should the fixed price${forLine(d, i)} include? The supplier reads this, so it's what they agree to do.`, options: [], placeholder: "What they do, and what you get at the end", skip: "Skip" };
  const code = askCode(d, f);
  if (code) return code;
  // The chart of accounts asks who pays. Without one, or when it doesn't, this does.
  if (!d.costCenter && f.costCenters.length && !skipped("costCenter") && !codeOf(d, f).chart?.parts.some(isCentre)) return { field: "costCenter", text: "Which cost centre pays for it?", options: asOptions(f.costCenters), skip: "I don't know" };
  if (f.departments?.length && !d.department && !skipped("department")) return { field: "department", text: "Which department is this for? It decides who approves it.", options: asOptions(f.departments), skip: "I don't know" };
  for (const q of f.questions) if (q.required && (d.answers[q.fieldKey] === undefined || d.answers[q.fieldKey] === "")) return { field: `q:${q.fieldKey}`, text: q.helpText ? `${q.name}? ${q.helpText}` : /[?.]$/.test(q.name) ? q.name : `${q.name}?`, options: q.fieldType === "DROPDOWN" ? asOptions(q.options) : q.fieldType === "CHECKBOX" ? [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }] : [] };
  const large = needsReason(draftTotal(d), d.currency);
  if (!d.reason && (large || !skipped("reason"))) return { field: "reason", text: large ? "What's it for? At this amount the people approving it need to know why." : "What's it for? Approvers decide faster when they know.", options: [], placeholder: "One line is enough", ...(!large && { skip: "Skip" }) };
  return null;
}

const UNIT: Record<string, number> = { k: 1e3, thousand: 1e3, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, m: 1e6, mn: 1e6, million: 1e6, cr: 1e7, crore: 1e7, crores: 1e7 };
const SIGN: Record<string, string> = { "₹": "INR", rs: "INR", inr: "INR", rupees: "INR", $: "USD", usd: "USD", dollars: "USD", "€": "EUR", eur: "EUR", euros: "EUR", "£": "GBP", gbp: "GBP", pounds: "GBP", aed: "AED", sgd: "SGD", aud: "AUD", cad: "CAD" };
const AMOUNT = "(₹|\\$|€|£|rs\\.?|inr|usd|eur|gbp|aed|sgd|aud|cad)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(thousand|lakhs?|lacs?|million|crores?|mn|cr|k|l|m)?\\b\\s*(rupees|dollars|euros|pounds|inr|usd|eur|gbp|aed|sgd|aud|cad)?";

const RANGE = new RegExp(`${AMOUNT}\\s*(?:-|–|to|and|or)\\s*${AMOUNT}`);
/** "50-60k" or "between 50 and 60 thousand": the higher figure, so what's approved covers it. */
function topOfRange(text: string): { value: number; currency: string | null } | null {
  const m = text.toLowerCase().match(RANGE);
  if (!m) return null;
  const n = (x: string, unit?: string) => Number(x.replace(/,/g, "")) * (unit ? UNIT[unit] : 1), sign = (x?: string) => SIGN[(x ?? "").replace(".", "")];
  const low = n(m[2], m[3] ?? m[7]), high = n(m[6], m[7]);
  return high > low ? { value: Math.round(high * 100) / 100, currency: sign(m[1]) ?? sign(m[5]) ?? sign(m[8]) ?? sign(m[4]) ?? null } : null;
}

/** "₹1.5 lakh" is 150000 rupees. Reads the first amount in the text, or the top of a range. */
export function parseAmount(text: string): { value: number; currency: string | null } | null {
  const range = topOfRange(text), m = text.toLowerCase().match(new RegExp(AMOUNT));
  if (range) return range;
  if (!m) return null;
  const value = Number(m[2].replace(/,/g, "")) * (m[3] ? UNIT[m[3]] : 1);
  return Number.isFinite(value) ? { value: Math.round(value * 100) / 100, currency: SIGN[(m[1] ?? "").replace(".", "")] ?? SIGN[m[4] ?? ""] ?? null } : null;
}

const EMAIL = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i;
export const emailIn = (text: string) => text.match(EMAIL)?.[0].replace(/[.]+$/, "").toLowerCase() ?? null;
/** Someone changing their mind rather than answering the question. */
const CHANGES_SOMETHING = /^(please )?(change|make|add|also|remove|delete|drop|actually|instead|wait|no[, ]|sorry|update|set|switch|use )/i;
const UNSURE = /^(skip|not sure|no idea|i? ?(don'?t|do not) (know|have)( it| one)?|unknown|none|n\/?a|later|tbd|no|any|anyone|whoever)( yet)?[.!]?$/i;

/** One change to the draft, plus anything to say about it. */
export type Change = { draft: Draft; notes: string[] };
const line = (d: Draft, i: number, x: Partial<DraftLine>): Draft => ({ ...d, lines: d.lines.map((l, k) => (k === i ? { ...l, ...x } : l)) });

/** What was skipped for single items. They're counted by position, so they only hold while the items before them stay put. */
const PER_LINE = /^(price|catalog|scope|lineEmail):/;
const settled = (d: Draft, lines: DraftLine[]) => (d.lines.every((l, i) => lines[i] && same(lines[i].description, l.description)) ? d.skipped : d.skipped.filter(s => !PER_LINE.test(s)));
/** An end that follows from the start and the months or weeks doesn't need asking for. */
const withEnd = (l: DraftLine): DraftLine => { const end = l.service && l.startDate && !l.endDate ? endFrom(new Date(l.startDate), l.quantity, l.unit) : null; return end ? { ...l, endDate: iso(end) } : l; };
const fit = (l: DraftLine): DraftLine => (l.service ? withEnd(l.fixed ? { ...l, quantity: 1, unit: null } : l) : { ...l, fixed: false, startDate: null, endDate: null, scope: null });
const retitled = (d: Draft, lines: DraftLine[]) => (!lines.length ? null : !d.title || d.title === titleFor(d.lines) ? titleFor(lines) : d.title);

/** Saves an item as someone filled it in, in place of the one at that position or after the last one. */
export function putLine(d: Draft, i: number, l: DraftLine): Draft {
  const old = d.lines[i], renamed = !!old && !same(old.description, l.description);
  // A different thing, or a different price, isn't the catalogue's any more.
  const next = fit(old?.sku && (renamed || old.unitPrice !== l.unitPrice) ? { ...l, sku: null, ...NO_SUPPLIER } : l), lines = old ? d.lines.map((x, k) => (k === i ? next : x)) : [...d.lines, next];
  const again = (s: string) => (old ? PER_LINE.test(s) && Number(s.split(":")[1]) === i && (renamed || (s.startsWith("price:") && old.unitPrice != null)) : next.service && !next.startDate && (s === "start" || s === "end"));
  return { ...d, lines, title: retitled(d, lines), skipped: d.skipped.filter(s => !again(s)) };
}
export function removeLine(d: Draft, i: number): Draft {
  const lines = d.lines.filter((_, k) => k !== i);
  return { ...d, lines, title: retitled(d, lines), unclear: d.unclear?.line === undefined ? d.unclear : null, skipped: d.skipped.filter(s => !PER_LINE.test(s)) };
}

export function skipAsk(d: Draft, field: string): Draft {
  if (field.startsWith("lineSupplier:")) return { ...d, unclear: null };
  if (field === "supplier") return { ...d, supplier: { kind: "find" }, unclear: null };
  return { ...d, skipped: [...new Set([...d.skipped, field])] };
}

/** Opens a settled point again, so it's asked about next. */
export function reopen(d: Draft, field: string): Draft {
  const next = { ...d, skipped: d.skipped.filter(s => s !== field && !(field === "supplier" && s === "supplierEmail") && s !== field.replace("price:", "catalog:")) }, i = Number(field.split(":")[1]);
  switch (field.split(":")[0]) {
    case "quantity": return next.lines[i] ? line(next, i, { quantity: null, fixed: false }) : next;
    case "price": return next.lines[i] ? line(next, i, { unitPrice: null, sku: null, ...(next.lines[i].sku && NO_SUPPLIER) }) : next;
    case "remove": return removeLine(next, i);
    case "lineSupplier": return next.lines[i] ? { ...line(next, i, NO_SUPPLIER), unclear: { name: "", options: [], line: i }, skipped: next.skipped.filter(s => s !== `lineEmail:${i}`) } : next;
    case "start": return { ...next, skipped: next.skipped.filter(s => s !== "end"), lines: next.lines.map(l => ({ ...l, startDate: null, endDate: null })) };
    case "end": return { ...next, lines: next.lines.map(l => ({ ...l, endDate: null })) };
    case "scope": return next.lines[i] ? line(next, i, { scope: null }) : next;
    case "category": return { ...next, category: null };
    case "supplier": return { ...next, supplier: null, unclear: null, lines: next.lines.map(l => ({ ...l, ...NO_SUPPLIER })) };
    case "delivery": return { ...next, deliveryLocation: null };
    case "date": return { ...next, requiredDate: null };
    case "costCenter": return { ...next, costCenter: null };
    case "chart": return { ...next, chart: "", codes: undefined, costCenter: null, skipped: next.skipped.filter(s => !s.startsWith("code:")) };
    case "code": return { ...next, codes: { ...next.codes, [field.slice(5)]: "" } };
    case "department": return { ...next, department: null };
    case "reason": return { ...next, reason: null };
    case "q": { const answers = { ...next.answers }; delete answers[field.slice(2)]; return { ...next, answers }; }
    default: return next;
  }
}

/** Reads a plain answer to the question that was asked. Null when it's something else and has to be understood properly. */
export function applyAnswer(d: Draft, field: string, raw: string, f: Facts): Change | null {
  const text = raw.trim(), few = text.split(/\s+/).length, [kind, key] = [field.split(":")[0], field.slice(field.indexOf(":") + 1)], i = Number(key);
  const ok = (draft: Draft, ...notes: string[]): Change => ({ draft, notes });
  const pick = (list: string[]) => list.find(x => x.toLowerCase() === text.toLowerCase());
  if (UNSURE.test(text) && !["what", "quantity", "category", "q"].includes(kind)) {
    const must = kind === "chart" || (kind === "code" && codeOf(d, f).open.some(p => String(p.position) === key));
    if (kind === "scope" && scopeNeeded(d, i)) return ok(d, "Suppliers can't quote without it. A line or two is enough, and Procurement can add to it.");
    if (kind === "reason" && needsReason(draftTotal(d), d.currency)) return ok(d, "This one's needed at this amount. A few words will do.");
    return must ? ok(d, "Your workspace needs this one filled in. Choose the closest, and Procurement can correct it later.") : ok(skipAsk(d, field));
  }
  // What a service includes often starts with "Set up" or "Remove", and that isn't a change of mind.
  if (kind === "scope" ? /^(actually|wait|sorry|no[, ])/i.test(text) : CHANGES_SOMETHING.test(text)) return null;
  switch (kind) {
    case "quantity": {
      if (/^(one |a )?fixed( price| fee| amount)?$|^one[- ]off$/i.test(text)) return ok(line(d, i, { fixed: true, quantity: 1, unit: null }));
      const m = text.match(/^(?:about |around |just |only |i need |we need )?(\d[\d,]*(?:\.\d+)?)\s*([a-z]+)?[.!]?$/i), n = m && Number(m[1].replace(/,/g, ""));
      return n && n > 0 ? ok(line(d, i, { quantity: n, ...(d.lines[i].service && m![2] && { unit: m![2] }) })) : null;
    }
    case "price": {
      const range = topOfRange(text), a = few <= (range ? 12 : 6) && !/\bfrom\b/i.test(text) ? range ?? parseAmount(text) : null;
      if (!a || a.value <= 0) return null;
      // Two currencies in one request would be added up as if they were the same money.
      if (a.currency && a.currency !== d.currency && d.lines.some((l, k) => k !== i && l.unitPrice != null)) return ok(d, `The rest of this request is in ${d.currency}, so I need this price in ${d.currency} too.`);
      const total = !d.lines[i].fixed && /\b(total|altogether|in all|for all)\b/i.test(text), qty = d.lines[i].quantity ?? 1;
      return ok({ ...line(d, i, { unitPrice: total ? Math.round((a.value / qty) * 100) / 100 : a.value }), ...(a.currency && { currency: a.currency }) }, ...(range ? ["I've used the top of that range, so the approval covers it."] : []));
    }
    case "category": { const c = pick(f.categories) ?? (f.categories.length ? undefined : few <= 5 ? text : undefined); return c ? ok({ ...d, category: c }) : null; }
    case "delivery": { const a = pick(f.addresses) ?? (f.addresses.length === 0 || few >= 4 ? text : undefined); return a ? ok({ ...d, deliveryLocation: a.slice(0, 500) }) : null; }
    case "department": { const x = pick(f.departments ?? []); return x ? ok({ ...d, department: x }) : null; }
    case "costCenter": { const c = pick(f.costCenters); return c ? ok({ ...d, costCenter: c }) : null; }
    case "chart": { const c = (f.charts ?? []).find(x => x.id === text) ?? findCode((f.charts ?? []).map(x => ({ code: x.code, label: x.name })), text).hit, chart = c && (f.charts ?? []).find(x => x === c || x.code === c.code); return chart ? ok({ ...d, chart: chart.id, codes: undefined }) : null; }
    case "code": {
      const w = codeOf(d, f), p = w.chart?.parts.find(x => String(x.position) === key);
      if (!p) return null;
      const { hit, close } = findCode(p.options, text);
      // The cost centre is kept once, on the request, and the code follows it.
      if (hit && p.kind === "centre" && f.costCenters.includes(hit.label)) { const { [key]: _old, ...codes } = d.codes ?? {}; return ok({ ...d, costCenter: hit.label, codes }); }
      if (hit) return ok({ ...d, chart: w.chart!.id, codes: { ...d.codes, [key]: hit.code } });
      if (close.length > 1) return ok(d, `More than one fits: ${close.slice(0, 5).map(o => `${plainLabel(o)} (${o.code})`).join(", ")}${close.length > 5 ? " and others" : ""}. Which one?`);
      return few <= 4 ? ok(d, `I couldn't find "${text.slice(0, 60)}" among the codes.`) : null;
    }
    case "date": return few <= 6 ? withDate(d, text) : null;
    case "start": {
      const p = few <= 14 ? parsePeriod(text) : null;
      if (!p?.start) return p?.end ? ok({ ...d, lines: d.lines.map(l => (l.service && !l.startDate && !l.endDate ? { ...l, endDate: iso(p.end!) } : l)) }) : null;
      if (isPast(p.start)) return ok(d, `${day(p.start)} has already passed.`);
      return ok({ ...d, lines: d.lines.map(l => (l.service && !l.startDate && !l.endDate ? withEnd({ ...l, startDate: iso(p.start!), endDate: p.end ? iso(p.end) : null }) : l)) });
    }
    case "end": {
      if (/^(it'?s )?(a |just )?(one[- ]off|one time|once|same day)$/i.test(text)) return ok({ ...d, lines: d.lines.map(l => (l.service && l.startDate && !l.endDate ? { ...l, endDate: l.startDate } : l)) });
      const p = few <= 10 ? parsePeriod(text) : null, date = p?.span ? null : p?.end ?? parseRequiredDate(text), early = date && d.lines.find(l => l.service && l.startDate && !l.endDate && date < new Date(l.startDate));
      if (!p?.span && !date) return null;
      if (early) return ok(d, `That's before it starts, on ${day(new Date(early.startDate!))}.`);
      return ok({ ...d, lines: d.lines.map(l => (l.service && l.startDate && !l.endDate ? { ...l, endDate: iso(p!.span ? lastDay(new Date(l.startDate), p!.span) : date!) } : l)) });
    }
    case "scope": return d.lines[i] ? ok(line(d, i, { scope: text.slice(0, 2000) })) : null;
    case "lineEmail": { const e = emailIn(text); return e && d.lines[i] ? ok(line(d, i, { supplierEmail: e })) : null; }
    case "supplierEmail": { const e = emailIn(text); return e && d.supplier?.kind === "new" ? ok({ ...d, supplier: { ...d.supplier, email: e } }) : null; }
    case "reason": return ok({ ...d, reason: text.slice(0, 1000) });
    case "q": {
      const q = f.questions.find(x => x.fieldKey === key);
      if (!q) return null;
      const v = q.fieldType === "NUMBER" ? (Number.isFinite(Number(text.replace(/,/g, ""))) ? Number(text.replace(/,/g, "")) : undefined) : q.fieldType === "CHECKBOX" ? (/^y(es)?$/i.test(text) ? true : /^no?$/i.test(text) ? false : undefined) : q.fieldType === "DROPDOWN" ? pick(q.options) : q.fieldType === "DATE" ? parseRequiredDate(text)?.toISOString().slice(0, 10) : text.slice(0, 2000);
      return v === undefined ? ok(d, q.options.length ? "Please choose one of the answers below." : q.fieldType === "NUMBER" ? "That needs to be a number." : q.fieldType === "DATE" ? "I couldn't read that as a date. Try 15 March." : "Please answer yes or no.") : ok({ ...d, answers: { ...d.answers, [key]: v } });
    }
    default: return null;
  }
}

function withDate(d: Draft, words: string): Change | null {
  const date = parseRequiredDate(words);
  if (!date) return null;
  if (isPast(date)) return { draft: d, notes: [`${day(date)} has already passed.`] };
  const urgent = /\b(asap|urgent|today|tomorrow|immediately)\b/i.test(words) && d.priority === "MEDIUM";
  return { draft: { ...d, requiredDate: date.toISOString().slice(0, 10), ...(urgent && { priority: "HIGH" as const }) }, notes: [] };
}

// ─── A whole message at once ─────────────────────────────────────────────────

/** What a message says, read by the model or by patterns. Null means it wasn't mentioned. */
export type Heard = {
  title?: string | null; category?: string | null; currency?: string | null; supplierName?: string | null; supplierEmail?: string | null; requiredDate?: string | null;
  deliveryLocation?: string | null; costCenter?: string | null; priority?: Draft["priority"] | null; reason?: string | null;
  lines?: { description: string; quantity?: number | null; unit?: string | null; unitPrice?: number | null; service?: boolean | null; fixed?: boolean | null; currency?: string | null; supplierName?: string | null; startDate?: string | null; endDate?: string | null; scope?: string | null }[];
  answers?: Record<string, unknown>;
};
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const titleFor = (lines: DraftLine[]) => { const t = lines.slice(0, 3).map(l => l.description).join(", "); return (lines.length > 3 ? `${t} and more` : t).slice(0, 120).replace(/^./, c => c.toUpperCase()); };
const NUMBERS = /\d|\b(an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|twenty|fifty|hundred|thousand|lakh|crore)\b/i;

/** "office chairs" reads better as "Office chairs", but "iPhone" stays as it is. */
const tidy = (x: string) => (/^[a-z]+\b/.test(x) ? x[0].toUpperCase() + x.slice(1) : x);
const code = (c: string | null | undefined) => (/^[a-z]{3}$/i.test(c?.trim() ?? "") ? c!.trim().toUpperCase() : null);

/**
 * A request has one currency. Finds which, and which priced lines are in another one, whose prices can't be used.
 * `kept` is the currency of prices already on the request that this message leaves alone.
 */
export function oneCurrency(lines: { unitPrice?: number | null; currency?: string | null }[], stated: string | null | undefined, fallback: string, kept: string | null = null): { currency: string; other: number[] } {
  const priced = lines.map((l, i) => ({ i, c: l.unitPrice ? code(l.currency) : null })).filter(x => x.c);
  const currency = priced.length ? kept ?? priced[0].c! : code(stated) ?? fallback;
  return { currency, other: priced.filter(x => x.c !== currency).map(x => x.i) };
}

/** "The March conference" names an event. It doesn't say when they need it. */
export function namesEvent(date: string, message: string): boolean {
  const month = date.trim().match(/^(?:in |by )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/i)?.[1];
  return !!month && new RegExp(`\\b(?:the|our|a|this year's)\\s+${month}[a-z]*\\s+[a-z]{3,}`, "i").test(message) && !new RegExp(`\\b(?:by|before|in|until|end of)\\s+${month}`, "i").test(message);
}

/** When a service runs, from words or dates. What was there before stays unless something new was said. */
function heardPeriod(l: NonNullable<Heard["lines"]>[number], old: DraftLine | undefined): { startDate: string | null; endDate: string | null; gone: Date | null } {
  const p = parsePeriod([l.startDate, l.endDate && !/^(to|until|till|for)\b/i.test(l.endDate) && !parsePeriod(l.endDate).span ? `to ${l.endDate}` : l.endDate].filter(Boolean).join(" "));
  const before = old?.startDate ? new Date(old.startDate) : null, gone = p.start && isPast(p.start) && iso(p.start) !== old?.startDate ? p.start : null, start = gone ? null : p.start ?? before;
  const end = p.end ?? (p.span && start ? lastDay(start, p.span) : null), kept = old?.endDate && (!start || start <= new Date(old.endDate)) ? old.endDate : null;
  return { startDate: start ? iso(start) : null, endDate: end && !(start && end < start) && !isPast(end) ? iso(end) : kept, gone };
}

/** Adds what was heard to the draft. The supplier's name is left to the caller, who can look it up. */
/**
 * Whether it's work, and whether the price is for the whole of it. The AI calls almost any price fixed, and believing it would
 * turn six months at 9,000 into 9,000 in all. So something counted is priced for each one, unless they called the price fixed.
 */
export function pricedAs(l: Pick<NonNullable<Heard["lines"]>[number], "description" | "quantity" | "unit" | "service" | "fixed">, message: string, old?: DraftLine): { service: boolean; fixed: boolean } {
  const says = /\b(fixed|flat|lump)\b/i.test(message), timed = chargeFor(false, l.unit) !== "other";
  const whole = (l.fixed ?? old?.fixed ?? false) && ((l.quantity ?? 1) <= 1 || (says && (!timed || l.quantity === old?.quantity)));
  const service = l.service || (l.service == null && old ? old.service : whole && (l.service == null || SERVICE.test(l.description)));
  return { service: !!service, fixed: whole && !!service };
}
/** The thing itself, when what's included was added to its name as well. */
export function nameOnly(l: Pick<NonNullable<Heard["lines"]>[number], "description" | "scope">): string {
  const name = l.description.trim(), scope = l.scope?.trim().toLowerCase();
  const short = scope && name.toLowerCase().endsWith(scope) ? name.slice(0, -scope.length).replace(/[\s,;:.(–-]+$/, "") : name;
  return short.length >= 3 ? short : name;
}
export function mergeHeard(d: Draft, h: Heard, message: string, f: Facts): Change {
  let next = { ...d };
  const notes: string[] = [], numbers = NUMBERS.test(message);
  if (h.lines?.length) {
    const before = d.lines;
    const lines = h.lines.map((l, i): DraftLine => {
      const old = before.find(b => same(b.description, l.description)) ?? (before.length === h.lines!.length ? before[i] : undefined);
      // A figure that appears from nowhere was made up, so it's asked about instead.
      const quantity = numbers || l.quantity === old?.quantity ? l.quantity ?? old?.quantity ?? null : old?.quantity ?? null;
      const unitPrice = numbers || l.unitPrice === old?.unitPrice ? (l.unitPrice && l.unitPrice > 0 ? l.unitPrice : null) ?? old?.unitPrice ?? null : old?.unitPrice ?? null;
      const { service, fixed } = pricedAs(l, message, old);
      const named = old && same(old.description, l.description), kept = named && old.unitPrice === unitPrice;
      const when = service ? heardPeriod(l, old) : null;
      if (when?.gone) notes.push(`${day(when.gone)} has already passed.`);
      return fit({ description: old && same(old.description, l.description) ? old.description : tidy(nameOnly(l).slice(0, 300)), quantity: fixed ? 1 : quantity && quantity > 0 ? quantity : null, unit: fixed ? null : l.unit ?? old?.unit ?? null, unitPrice, service, fixed, ...(when && { startDate: when.startDate, endDate: when.endDate, scope: l.scope?.trim().slice(0, 2000) || old?.scope || null }),
        ...(kept && { sku: old.sku }), ...(named && (kept || !old.sku) && { supplierId: old.supplierId, supplierName: old.supplierName, supplierEmail: old.supplierEmail, siteId: old.siteId }) });
    });
    next.skipped = settled(d, lines);
    if (lines.some(l => l.service && !l.startDate && !before.some(b => same(b.description, l.description)))) next.skipped = next.skipped.filter(s => s !== "start" && s !== "end");
    // Prices this message didn't touch are still in the request's own currency.
    const untouched = h.lines.some(l => { const old = before.find(b => same(b.description, l.description)); return old?.unitPrice != null && old.unitPrice === l.unitPrice && (code(l.currency) ?? d.currency) === d.currency; });
    const { currency, other } = oneCurrency(h.lines, h.currency, d.currency, untouched ? d.currency : null);
    next.currency = currency;
    next.lines = lines.map((l, i) => (other.includes(i) ? { ...l, unitPrice: null } : l)).slice(0, 50);
    if (other.length) notes.push(`A request can only have one currency, and this one is in ${currency}. I need the price of ${other.map(i => `"${lines[i].description}"`).join(" and ")} in ${currency} too, or you can raise a separate request.`);
  } else if (code(h.currency)) next.currency = code(h.currency)!;
  const category = h.category && (f.categories.length ? f.categories.find(c => same(c, h.category!)) : h.category.trim().slice(0, 100));
  if (category) next.category = category;
  const place = h.deliveryLocation?.trim();
  if (place) next.deliveryLocation = f.addresses.find(a => same(a, place)) ?? (f.addresses.filter(a => a.toLowerCase().includes(place.toLowerCase())).length === 1 ? f.addresses.find(a => a.toLowerCase().includes(place.toLowerCase()))! : place.slice(0, 500));
  const centre = h.costCenter && f.costCenters.find(c => same(c, h.costCenter!) || c.toLowerCase().includes(h.costCenter!.toLowerCase()));
  if (centre) next.costCenter = centre;
  if (h.priority && h.priority !== "MEDIUM") next.priority = h.priority;
  if (h.reason?.trim()) next.reason = h.reason.trim().slice(0, 1000);
  for (const [k, v] of Object.entries(h.answers ?? {})) {
    if (v == null || v === "") continue;
    const got = f.questions.some(q => q.fieldKey === k) && applyAnswer(next, `q:${k}`, v === true ? "yes" : v === false ? "no" : String(v), f);
    if (got && got.notes.length === 0) next = got.draft;
  }
  if (h.requiredDate && !namesEvent(h.requiredDate, message)) {
    const got = withDate(next, h.requiredDate);
    if (got) { next = got.draft; notes.push(...got.notes); } else notes.push(`I couldn't tell which date "${h.requiredDate}" is.`);
  }
  // A title that only listed the items follows them; one that says what it's for is kept.
  const listed = !d.title || d.title === titleFor(d.lines);
  next.title = (h.title?.trim() || (listed && next.lines.length ? titleFor(next.lines) : d.title))?.slice(0, 200) ?? null;
  return { draft: next, notes };
}

const NOT_A_THING = "k|thousand|lakhs?|lacs?|million|crores?|mn|cr|rupees|dollars|euros|pounds|inr|usd|eur|gbp|each|apiece|days?|weeks?|months?|years?|hours?|jan\\w*|feb\\w*|mar(?:ch)?|apr\\w*|may|june?|july?|aug\\w*|sep\\w*|oct\\w*|nov\\w*|dec\\w*";
const WORK = "services?|consult\\w*|training|maintenance|cleaning|repairs?|installation|set-?up|support|audit\\w*|catering|workshop|coaching|translation|security guards?|housekeeping", SERVICE = new RegExp(`\\b(${WORK})\\b`, "i");
const NEXT_ITEM = new RegExp(`(?:,\\s+(?:and\\s+)?|;\\s*|\\n\\s*(?:[-•*]\\s*)?|\\s+(?:and|plus|also)\\s+)(?=\\d[\\d,]*\\s+(?!(?:${NOT_A_THING})\\b)[a-z]|(?:(?!and\\b)[a-z]+\\s+){0,2}(?:${WORK})\\b[^,;\\n]*\\d)`, "gi");
/** A price for one of something, which ends what's said about that thing. */
const PRICED = new RegExp(`(?:\\bat|@)\\s*${AMOUNT}|${AMOUNT}\\s*(?:each|apiece|per\\b|an? (?:piece|hour|day|week|month|year)\\b)`, "i");
/** "10 laptops at 60k and 5 mice at 500" is two items. Only splits where each part starts with how many. */
function itemsIn(text: string): string[] {
  const out: string[] = []; let from = 0;
  for (const m of text.matchAll(NEXT_ITEM)) {
    // "for our 2 teams and 5 managers" is still about who it's for.
    const before = text.slice(from, m.index), counted = /\d/.test(text[m.index + m[0].length] ?? "");
    if (!/[,;\n]/.test(m[0]) && /\b(for|to|with|between)\b[^,;\n]*$/i.test(before) && !PRICED.test(before)) continue;
    // "cleaning and maintenance at 9,000" is one thing with one price.
    if (!counted && !PRICED.test(before)) continue;
    out.push(text.slice(from, m.index)); from = m.index + m[0].length;
  }
  return [...out, text.slice(from)];
}

/** Reads a message by its patterns, for when no AI is available. Finds less, but never makes anything up. */
export function hearByPattern(message: string, f: Pick<Facts, "categories">): Heard {
  const said = message.trim().replace(/^(?:(?:please|also|and|plus|add)\s+)+/i, ""), parts = itemsIn(said);
  if (parts.length === 1) return readOne(said, f);
  const read = parts.map(p => readOne(p, f)), first = <K extends keyof Heard>(k: K) => read.map(x => x[k]).find(v => v != null) ?? null, names = [...new Set(read.map(x => x.supplierName).filter(Boolean))];
  return {
    category: first("category"), currency: first("currency"), supplierEmail: first("supplierEmail"), requiredDate: first("requiredDate"), deliveryLocation: first("deliveryLocation"), reason: first("reason"), priority: first("priority"),
    supplierName: names.length === 1 ? names[0] : null, lines: read.flatMap(x => (x.lines ?? []).map(l => ({ ...l, currency: x.currency, ...(names.length > 1 && { supplierName: x.supplierName }) }))),
  };
}
/** "for six months" is how much of a service, unless they already said another number. Years are counted in months. */
function lasting(m: RegExpMatchArray | null, quantity: number | null): { quantity?: number; unit?: string; endDate?: string } {
  const span = m && parsePeriod(`${m[1]} ${m[2]}`).span;
  if (!span) return {};
  return quantity != null ? { endDate: `${span.n} ${span.unit}s` } : span.unit === "year" ? { quantity: span.n * 12, unit: "months" } : { quantity: span.n, unit: `${span.unit}s` };
}
function readOne(message: string, f: Pick<Facts, "categories">): Heard {
  // Leaves out "Hi team," and the signature of a pasted email.
  const body = message.trim().replace(/^(hi|hello|hey|dear)\b[^\n,\d]{0,40}(,|\n)/i, "").replace(/\n\s*(many thanks|thanks|thank you|regards|best|kind regards|best regards|cheers)\b[^\n]{0,30}(\n[\s\S]*)?$/i, "");
  const text = body.replace(/\s+/g, " ").trim(), low = text.toLowerCase();
  let rest = text;
  const take = (re: RegExp) => { const m = rest.match(re); if (m) rest = rest.replace(m[0], " "); return m; };
  const email = emailIn(text); if (email) rest = rest.replace(EMAIL, " ");
  const supplier = take(/\b(?:from|buy from|supplier(?: is)?|vendor(?: is)?)\s+(?!(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b|\d)([A-Z0-9][\w&.'’-]*(?:\s+(?:&|and|[A-Z0-9][\w&.'’-]*))*)/);
  const service = SERVICE.test(text), by = service && !supplier ? take(/\bby\s+(?!(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun|Next|The|End)[a-z]*\b)([A-Z][\w&.'’-]*(?:\s+(?:&|[A-Z0-9][\w&.'’-]*))*)/) : null, hours = service ? take(/\b(?:for\s+)?(\d+)\s+hours?\b/i) : null, starts = service ? take(new RegExp(`\\b(?:from|starting(?: on| in| from)?|beginning(?: on| in)?)\\s+((?:the )?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\\s+\\d{4})?|next (?:week|month)|tomorrow)`, "i")) : null, lasts = service ? take(/\b(?:for|over)\s+(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(days?|weeks?|months?|years?)\b/i) : null;
  const when = take(/\b(?:by|before|needed by|due|on)\s+((?:the )?(?:end of|next|this)?\s*(?:\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9}(?: \d{4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?: \d{1,2}(?:st|nd|rd|th)?)?(?: \d{4})?|week|month|quarter|year|mon(?:day)?|tues(?:day)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|tomorrow|today))\b/i)
    ?? take(/\b(next week|next month|this month|this week|tomorrow|today|asap|urgently|in \w+ (?:days?|weeks?|months?))\b/i);
  let whole: RegExpMatchArray | null = null;
  const cost = take(new RegExp(`(?:\\b(?:at|for|around|about|approx(?:imately)?|costing|budget(?: of)?|@|roughly)\\s*)?${AMOUNT}\\s*(each|per [a-z]+|apiece|an? (?:piece|hour|day|week|month|year)|total|in total|altogether)`, "i"))
    ?? take(new RegExp(`\\b(?:at|around|about|approx(?:imately)?|costing|budget(?: of)?|@|roughly)\\s*${AMOUNT}`, "i")) ?? (whole = take(new RegExp(`\\bfor\\s*${AMOUNT}(?!\\s*[a-z])`, "i"))) ?? take(new RegExp(AMOUNT.replace(")?", ")"), "i"));
  const why = rest.match(/\b(?:for|because|to)\s+((?:the|our|my|a|an|new|we)\s[^.?!]+)/i); if (why) rest = rest.replace(why[0], " ");
  const place = take(/\b(?:deliver(?:ed|y)?|ship(?:ped)?|sent?) (?:it |them )?(?:to|at) ([^,.;]+?)(?=\s+(?:for|because|at|by|before)\b|[,.;]|$)/i);
  const plain = rest.replace(/^(\W*(hi|hello|hey|please|can you|could you|i'd|i|we|need|want|would|like|to|buy|order|get|purchase|some|a|an)\b)+/gi, "").trim();
  // A number counts how many only when it comes first: "MacBook Pro 14" isn't fourteen of anything.
  const m = plain.match(/^(\d[\d,]*(?:\.\d+)?)\s*(?:x\s+|nos\.?\s+|pcs\.?\s+|units?\s+(?:of\s+)?)?(\D.*)$/i);
  const thing = (m ? m[2] : plain).split(/[,;?!]|\.\s/)[0].replace(/[\s,.;:-]+$/, "").replace(/\s+/g, " ").trim();
  const quantity = m ? Number(m[1].replace(/,/g, "")) : null, amount = cost ? parseAmount(cost[0].replace(/^\D*?(?=[₹$€£\d]|rs|inr|usd)/i, "")) : null;
  const total = !!cost && /total|altogether/i.test(cost[0]);
  return {
    category: f.categories.find(c => low.includes(c.toLowerCase())) ?? null, currency: amount?.currency ?? null, supplierName: (supplier ?? by)?.[1].replace(/[.,]+$/, "") ?? null, supplierEmail: email,
    requiredDate: when?.[1] ?? null, deliveryLocation: place?.[1].trim() ?? null, reason: why?.[1]?.trim() ?? null, priority: /\b(urgent|urgently|asap|emergency|critical)\b/i.test(low) ? "HIGH" : null,
    lines: thing.length >= 2 ? [{ description: tidy(thing), quantity, unitPrice: amount ? (total && quantity ? Math.round((amount.value / quantity) * 100) / 100 : amount.value) : null, ...(service ? { service: true, startDate: starts?.[1] ?? null, ...(hours && quantity == null ? { quantity: Number(hours[1]), unit: "hours" } : lasting(lasts, quantity)), ...(whole && !hours && quantity == null && { quantity: 1, unit: null, fixed: true, endDate: lasts ? `${lasts[1]} ${lasts[2]}` : null }) } : { service: false }) }] : [],
  };
}

// ─── Handing it over ─────────────────────────────────────────────────────────

/** The draft in the shape the submit and preview endpoints take. */
export function asRequest(d: Draft) {
  const s = d.supplier;
  return {
    findSupplier: s?.kind === "find", title: d.title ?? (d.lines.length ? titleFor(d.lines) : ""), category: d.category ?? "", currency: d.currency, priority: d.priority, intakeSource: "CHATBOT" as const,
    requiredDate: d.requiredDate, deliveryLocation: d.deliveryLocation, costCenter: d.costCenter, ...(d.department && { department: d.department }), businessJustification: d.reason,
    chartOfAccountId: d.chart || null, ...(d.codes && Object.keys(d.codes).length && { glCoding: d.codes }),
    ...(Object.keys(d.answers).length && { customFieldAnswers: d.answers }),
    lineItems: d.lines.map(l => ({
      description: l.description, itemType: l.service ? "SERVICES" : "GOODS", pricingType: l.fixed ? "AMOUNT" : "QUANTITY", unit: l.unit, quantity: l.quantity ?? 1, unitPrice: l.unitPrice ?? 0, partNumber: l.sku,
      ...(l.service && { startDate: l.startDate, endDate: l.endDate, scope: l.scope }),
      ...(ownSupplier(l) ? { supplierId: l.supplierId ?? null, ...(l.supplierId && l.siteId && { siteId: l.siteId }), ...(!l.supplierId && { newSupplier: { name: l.supplierName!, email: l.supplierEmail ?? null } }) } : { supplierId: s?.kind === "file" ? s.id : null, ...(s?.kind === "new" && { newSupplier: { name: s.name, email: s.email } }) }),
    })),
  };
}
export const draftTotal = (d: Draft) => d.lines.reduce((s, l) => s + (l.quantity ?? 0) * (l.unitPrice ?? 0), 0);
