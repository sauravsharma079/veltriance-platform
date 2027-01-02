import { significantWords } from "@/lib/ai/words";

// How spending is coded for the accounts team. No database, so the form, the assistant and the server all fill in,
// check and describe a code the same way.

export type Code = { code: string; label: string };
/** centre: follows the request's cost centre. account: follows what this category is usually booked to. */
export type CodePart = { position: number; name: string; kind: "centre" | "account" | "other"; /** Has to be filled in, and has something to fill it with. */ needed: boolean; options: Code[] };
export type CodeChart = { id: string; name: string; code: string; currency: string; active: boolean; parts: CodePart[] };
export type Codes = Record<string, string>;
export type Coding = { chartId: string; codes: Codes };

export const partKind = (name: string, list: string | null): CodePart["kind"] =>
  list === "COST_CENTER" ? "centre" : list === "GL_ACCOUNT" || (!list && /\b(gl|ledger|account|expense)\b/i.test(name)) ? "account" : "other";

/** "5100 — IT Hardware Expense" in a list becomes "IT Hardware Expense" once the code is shown next to it. */
export const plainLabel = (o: Code) => { const rest = o.label.startsWith(o.code) ? o.label.slice(o.code.length).replace(/^[\s:.,–—-]+/, "") : o.label; return rest.trim() || o.label; };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Finds the code someone means: by the code, by its name, or by part of its name when only one fits. */
export function findCode(options: Code[], text: string | null | undefined): { hit: Code | null; close: Code[] } {
  const t = text?.trim();
  if (!t) return { hit: null, close: [] };
  const exact = options.find(o => same(o.code, t)) ?? options.find(o => same(o.label, t) || same(plainLabel(o), t));
  if (exact) return { hit: exact, close: [] };
  const close = t.length < 3 ? [] : options.filter(o => o.label.toLowerCase().includes(t.toLowerCase()));
  return { hit: close.length === 1 ? close[0] : null, close };
}

/** The codes most likely to be meant, for when there are too many to show. */
export function likelyCodes(options: Code[], about: string, take: number): Code[] {
  if (options.length <= take) return options;
  const words = significantWords(about), score = (o: Code) => { const has = significantWords(o.label); return words.filter(w => has.includes(w)).length; };
  return options.map((o, i) => ({ o, i, s: score(o) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, take).map(x => x.o);
}

export type Known = {
  chartId?: string | null; /** What a person chose. An empty one was left blank on purpose. */ codes?: Codes | null;
  costCentre?: string | null; category?: string | null; currency?: string | null; /** What this category was last booked to. */ usual?: Coding | null;
  /** Someone is there to choose, so nothing is chosen for them. Only a cost centre they've already named is carried over. */ ask?: boolean;
};
export type WorkedOut = { chart: CodeChart | null; codes: Codes; /** Parts that still have to be filled in. */ open: CodePart[]; /** A code someone chose that isn't offered. */ wrong: { part: CodePart; code: string } | null };

/** Fills in as much of an account code as can be known, and says what's left. */
export function workOut(charts: CodeChart[], k: Known): WorkedOut {
  const on = charts.filter(c => c.active), inCurrency = on.filter(c => c.currency === k.currency);
  const chart = k.chartId === "" ? null : charts.find(c => c.id === k.chartId) ?? (k.ask ? null : on.length === 1 ? on[0] : inCurrency.length === 1 ? inCurrency[0] : inCurrency.find(c => c.id === k.usual?.chartId)) ?? null;
  if (!chart) return { chart: null, codes: {}, open: [], wrong: null };
  const codes: Codes = {}, open: CodePart[] = [], mine = k.chartId && k.chartId !== chart.id ? null : k.codes; // Another chart's codes mean nothing here.
  let wrong: WorkedOut["wrong"] = null;
  for (const p of chart.parts) {
    const chosen = mine?.[String(p.position)], offered = (c?: string | null) => (c ? p.options.find(o => o.code === c)?.code : undefined);
    let code = offered(chosen);
    if (chosen && !code) wrong ??= { part: p, code: chosen };
    if (chosen === undefined) code = p.kind === "account" ? (k.ask ? undefined : suggested(chart, p, k)) : isCentre(p) ? findCode(p.options, k.costCentre).hit?.code : undefined;
    if (code) codes[String(p.position)] = code; else if (p.needed) open.push(p);
  }
  return { chart, codes, open, wrong };
}
/** The account this category usually goes to: what it was last booked to, or the only one that shares its name. */
export function suggested(chart: CodeChart, p: CodePart, k: Pick<Known, "usual" | "category">): string | undefined {
  if (p.kind !== "account") return undefined;
  const last = k.usual?.chartId === chart.id ? k.usual.codes[String(p.position)] : undefined;
  return p.options.find(o => o.code === last)?.code ?? forCategory(p.options, k.category);
}
/** The part that says who pays. */
export const isCentre = (p: CodePart) => p.options.length > 0 && (p.kind === "centre" || /cost cent(re|er)/i.test(p.name));
/** The cost centre an account code names. Undefined when its chart doesn't have one, so it has to be asked separately. */
export function centreOf(w: Pick<WorkedOut, "chart" | "codes">): string | null | undefined {
  const p = w.chart?.parts.find(isCentre), o = p?.options.find(x => x.code === w.codes[String(p.position)]);
  return p ? (o ? (p.kind === "centre" ? o.label : plainLabel(o)) : null) : undefined;
}

/** "IT Hardware" is booked to "IT Hardware Expense", when that's the only account it could be. */
function forCategory(options: Code[], category: string | null | undefined): string | undefined {
  const words = significantWords(category ?? "");
  if (words.length === 0) return undefined;
  const hits = options.filter(o => { const has = significantWords(o.label); return words.every(w => has.includes(w)); });
  return hits.length === 1 ? hits[0].code : undefined;
}

/** Whether requests here can't go in without a code. */
export const mustCode = (charts: CodeChart[]) => charts.some(c => c.active && c.parts.some(p => p.needed));

/** What stops a request going in, or null. */
export function codeProblem(charts: CodeChart[], w: WorkedOut): string | null {
  if (w.wrong) return `${w.wrong.code} isn't one of the ${w.wrong.part.name} codes any more. Choose another`;
  if (!w.chart) return mustCode(charts) ? "Choose which chart of accounts this belongs to" : null;
  return w.open.length ? `Choose the ${w.open.map(p => p.name).join(" and the ")} for the account code` : null;
}

export const codeString = (codes: Codes | null | undefined) => Object.keys(codes ?? {}).sort((a, b) => Number(a) - Number(b)).map(k => codes![k]).filter(Boolean).join(" - ");

/** A record's code, in words for people and in codes for the accounts. */
export type CodeText = { words: string; codes: string; chart: string | null };
export type Coded = { glCoaId?: string | null; glCoding?: unknown; glAccount?: string | null };
export const codesOf = (x: Coded): Codes | null => { const c = x.glCoding as Codes | null | undefined; return c && typeof c === "object" && Object.values(c).some(Boolean) ? c : null; };

/** Reads a code kept as text, such as "CC-3000 - 5100", back into its parts. Null unless every piece is a code on the chart. */
export function fromText(chart: CodeChart, text: string | null | undefined): Codes | null {
  const out: Codes = {}, left = [...chart.parts];
  for (const piece of (text ?? "").split(" - ").map(x => x.trim()).filter(Boolean)) {
    const at = left.findIndex(p => p.options.some(o => o.code === piece));
    if (at < 0) return null;
    out[String(left[at].position)] = piece; left.splice(at, 1);
  }
  return Object.keys(out).length ? out : null;
}

/** Orders from before each item kept its own code only have it as text. This gives them their parts back. */
export function withCodes<T extends Coded>(charts: CodeChart[], x: T | null | undefined, chartId?: string | null): T | null {
  if (!x || codesOf(x)) return x ?? null;
  const chart = charts.find(c => c.id === (x.glCoaId ?? chartId)), codes = chart && fromText(chart, x.glAccount);
  return codes ? { ...x, glCoaId: chart.id, glCoding: codes } : x;
}

export function readCode(charts: CodeChart[], x: Coded): CodeText | null {
  const chart = charts.find(c => c.id === x.glCoaId) ?? null, codes = codesOf(x) ?? (chart && fromText(chart, x.glAccount));
  if (!codes) return x.glAccount ? { words: x.glAccount, codes: x.glAccount, chart: chart?.name ?? null } : null;
  const words = Object.keys(codes).sort((a, b) => Number(a) - Number(b)).filter(k => codes[k]).map(k => { const o = chart?.parts.find(p => String(p.position) === k)?.options.find(v => v.code === codes[k]); return o ? plainLabel(o) : codes[k]; });
  return { words: words.join(", "), codes: codeString(codes), chart: chart?.name ?? null };
}

/** One code for everything on a record, or null when its items differ or one has none. */
export function oneCode(texts: (CodeText | null)[]): CodeText | null {
  const first = texts[0];
  return first && texts.every(t => t?.codes === first.codes && t.chart === first.chart) ? first : null;
}

/** Where a whole record is booked, a row for the chart and for each part of its code. */
export function bookedRows(charts: CodeChart[], lines: Coded[], chartId?: string | null): { rows: [string, string][]; /** One of them says who pays. */ centre: boolean } {
  const items = lines.map(l => withCodes(charts, l, chartId) ?? l), texts = items.map(l => readCode(charts, l)), one = oneCode(texts);
  if (!one) return { rows: texts.some(Boolean) ? [["Account codes", "Different for each item"]] : [], centre: false };
  const chart = charts.find(c => c.id === items[0].glCoaId), codes = codesOf(items[0]);
  if (!chart || !codes) return { rows: [["Account code", one.words]], centre: false };
  const parts = chart.parts.filter(p => codes[String(p.position)]).map(p => { const code = codes[String(p.position)], o = p.options.find(x => x.code === code), label = o && plainLabel(o); return { p, text: label && label !== code ? `${label} (${code})` : code }; });
  return { rows: [["Chart of accounts", chart.name], ...parts.map(({ p, text }): [string, string] => [p.name, text])], centre: parts.some(({ p }) => isCentre(p)) };
}
