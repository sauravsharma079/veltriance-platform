// A model asked to change one clause tends to reword the others too, and in a contract a reworded clause can mean something
// else. So it says which clauses it will change, and every other one is put back exactly as it was. No database.

type Clause = { n: number; title: string; text: string };
export type Parts = { opening: string; clauses: Clause[]; signing: string };

const START = /^[#*\s]*(\d{1,3})[.)]\s+(?=\S)/;
const SIGNING = /^[#*\s]*(?:in witness|signed (?:by|for)|signature|for and on behalf|_{5,})/i;
const key = (t: string) => t.toLowerCase().replace(/^[#*\s]*\d+[.)]\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const words = (t: string) => key(t).split(" ").filter(w => w.length > 3 && !["terms", "clause", "with", "this", "that", "limit"].includes(w));

export function partsOf(text: string): Parts {
  const p: Parts = { opening: "", clauses: [], signing: "" };
  let at: "opening" | "clauses" | "signing" = "opening";
  for (const line of text.split("\n")) {
    const m = START.exec(line), next = (p.clauses.at(-1)?.n ?? 0) + 1;
    // Only the next number starts a clause, so a list inside one isn't taken for more of them.
    if (at !== "signing" && m && Number(m[1]) === next) { at = "clauses"; p.clauses.push({ n: next, title: line.trim(), text: line }); }
    else if (at === "clauses" && SIGNING.test(line)) { at = "signing"; p.signing = line; }
    else if (at === "clauses") p.clauses.at(-1)!.text += `\n${line}`;
    else p[at] += (p[at] ? "\n" : "") + line;
  }
  return p;
}

const names = (said: string, c: Clause) => { const s = key(said), t = key(c.title); return !!s && (s === t || (t.length <= 80 && t.includes(s)) || (s.includes(t) && t.length > 3)) || new RegExp(`^(?:clause\\s*)?${c.n}[.)]?$`, "i").test(said.trim()); };
/** The clause of this contract that a playbook clause is about: "Payment terms" is about "4. PAYMENT". */
const about = (title: string, c: Clause) => words(title).some(w => words(c.title.slice(0, 80)).includes(w));

/**
 * `after`, with every clause that wasn't to change put back as it was in `before`. `changes` are headings as the model gave
 * them; `concede` are playbook titles. Anything that can't be matched is an error, in words the model can act on.
 */
export function keepTheRest(before: string, after: string, changes: string[], concede: string[] = []): string {
  const old = partsOf(before), now = partsOf(after);
  const missing = concede.find(t => !old.clauses.some(c => about(t, c)) && !changes.length);
  if (missing) throw new Error(`Say in changes which clause of the contract "${missing}" is about`);
  const open = (c: Clause) => changes.some(s => names(s, c)) || concede.some(t => about(t, c));
  if (!old.clauses.some(open) && now.clauses.length <= old.clauses.length) throw new Error(`None of the clauses named in changes is in the contract. Use its own headings: ${old.clauses.map(c => c.title.slice(0, 60)).join("; ")}`);
  const back = new Map<number, string>();
  for (const c of old.clauses) {
    if (open(c)) continue;
    const i = now.clauses.findIndex((x, j) => !back.has(j) && key(x.title) === key(c.title)), j = i >= 0 ? i : now.clauses.findIndex((x, k) => !back.has(k) && x.n === c.n && !old.clauses.some(o => o !== c && key(o.title) === key(x.title)));
    if (j < 0) throw new Error(`The new text left out "${c.title.slice(0, 60)}", which wasn't to change`);
    const n = now.clauses[j].n;
    // Its number may have moved because a clause was added before it.
    back.set(j, n === c.n ? c.text : c.text.replace(/^([#*\s]*)\d+/, `$1${n}`).replace(new RegExp(`^(\\s*)${c.n}\\.(?=\\d)`, "gm"), `$1${n}.`));
  }
  // One it added without saying so goes, if it's at the end; taken out of the middle it would leave the numbers wrong.
  const asked = (c: Clause) => open(c) || changes.some(s => about(s, c)), kept = [...now.clauses.keys()];
  while (kept.length && !back.has(kept.at(-1)!) && !asked(now.clauses[kept.at(-1)!])) kept.pop();
  const extra = kept.find(i => !back.has(i) && !asked(now.clauses[i]));
  if (extra !== undefined) throw new Error(`The new text added "${now.clauses[extra].title.slice(0, 60)}", which isn't in changes. List it there or leave it out`);
  const body = kept.map(i => (back.get(i) ?? now.clauses[i].text).trimEnd());
  return [old.opening.trimEnd(), ...body, old.signing.trimEnd()].filter(Boolean).join("\n\n").trim();
}
