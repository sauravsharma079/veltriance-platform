// Matching a supplier someone typed to the ones on file. "Acme Pvt. Ltd." and "acme" are the same company. No database.

const LEGAL = new Set(["ltd", "limited", "pvt", "private", "inc", "incorporated", "llc", "llp", "lp", "plc", "gmbh", "ag", "corp", "corporation", "co", "company", "sa", "bv", "nv", "pte", "pty", "srl", "spa", "the", "and"]);
const words = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/(\w)\.(?=\w\b)/g, "$1").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];

/** The part of a company's name that tells it apart. */
export function nameKey(name: string): string {
  const all = words(name), core = all.filter(w => !LEGAL.has(w));
  return (core.length ? core : all).join(" ");
}

/** How many single-letter changes turn one into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}

/** `exact`: that's them. `close`: worth asking "did you mean", never assumed. */
export function matchSuppliers<S extends { name: string }>(name: string, suppliers: S[]): { exact: S[]; close: S[] } {
  const key = nameKey(name);
  if (!key) return { exact: [], close: [] };
  const typed = key.split(" "), exact: S[] = [], close: S[] = [];
  for (const s of suppliers) {
    const k = nameKey(s.name), theirs = k.split(" ");
    if (k === key || k.replace(/ /g, "") === key.replace(/ /g, "")) { exact.push(s); continue; }
    const [few, many] = typed.length <= theirs.length ? [typed, theirs] : [theirs, typed];
    const contained = few.every(w => many.includes(w)) && few.join("").length >= 3;
    const typo = key.length >= 5 && distance(key, k) <= (key.length >= 9 ? 2 : 1);
    if (contained || typo) close.push(s);
  }
  return { exact, close: close.slice(0, 5) };
}
