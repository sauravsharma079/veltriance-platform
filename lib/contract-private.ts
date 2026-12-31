// What we'd settle for, and why, is ours alone. The step that writes a contract is never given it, and this catches it
// in anything on its way to a supplier. No database, so it can be tested on its own.

export type PrivateClause = { title: string; body: string; fallbackBody: string | null; guidance: string | null };

const plain = (t: string) => t.toLowerCase().replace(/(\d),(?=\d)/g, "$1").replace(/per ?cent/g, "%").replace(/[^a-z0-9%.]+|\.(?!\d)/g, " ").replace(/(\d) ?%/g, "$1%").trim();
const phrases = (t: string) => { const w = plain(t).split(" "); return new Set(w.slice(0, Math.max(0, w.length - 4)).map((_, i) => w.slice(i, i + 5).join(" "))); };
/** Amounts that mean something on their own: 21 days, 300%, 500000. */
const amounts = (t: string) => new Set((plain(t).match(/\d+(?:\.\d+)?%|\d+(?:\.\d+)? (?:day|week|month|year|hour)|\b\d{4,}(?:\.\d+)?\b/g) ?? []));

/** Says there is something more to be had, whatever it is and whether or not it's true. */
export const NAMES_IT = /\bfall-?back|\bplaybook\b|\balternative (?:wording|clause|position|provision)/i;

/**
 * The clauses whose private side `text` gives away. `known` is what the supplier has already seen or may see: our standard
 * wording, the contract so far, what was said. `loose` also counts a bare amount, for short text where one is no accident.
 */
export function givesAway(text: string, clauses: PrivateClause[], known: string, loose = false): string[] {
  const seen = phrases(known), said = phrases(text), seenAmounts = amounts(known), saidAmounts = amounts(text);
  return clauses.filter(c => [...phrases(c.fallbackBody ?? "")].some(p => said.has(p) && !seen.has(p))
    || (loose && [...amounts(`${c.fallbackBody ?? ""} . ${c.guidance ?? ""}`)].some(a => saidAmounts.has(a) && !seenAmounts.has(a)))).map(c => c.title);
}

/** Contracts are kept as plain text, so the marks some models add for headings and bold would show as they are. */
export const withoutMarkup = (t: string) => t.replace(/^#{1,6}\s+/gm, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/^[ \t]*-{3,}[ \t]*$\n?/gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
