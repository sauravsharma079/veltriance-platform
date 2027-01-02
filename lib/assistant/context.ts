import type { Organization } from "@prisma/client";
import { isBuyer, type Who } from "@/lib/assistant/areas";
import { money } from "@/lib/format";
import { activeModules } from "@/lib/licensing";
import { nameKey } from "@/lib/intake/supplier-match";
import { SUPPLIER_CODE } from "@/lib/assistant/understand";

/** Who is asking. Everything the assistant looks up is limited by this, never by the question. */
export type Ctx = { org: Organization; me: { id: string; role: string }; who: Who; buyer: boolean; now: Date };
export const contextOf = (org: Organization, me: { id: string; role: string }, now = new Date()): Ctx =>
  ({ org, me: { id: me.id, role: me.role }, who: { role: me.role, modules: activeModules(org) }, buyer: isBuyer(me.role), now });
export const has = (c: Ctx, m: string) => c.who.modules.includes(m);

export const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const list = (l: string[], word = "and") => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} ${word} ${l[l.length - 1]}`);
export const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
export const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Amounts in different currencies are listed, never added together. */
export function sums(rows: { currency: string; amount: unknown }[]): string {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.currency, (by.get(r.currency) ?? 0) + Number(r.amount ?? 0));
  return list([...by].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([c, v]) => money(v, c)));
}

/** The suppliers a message names: by code, by whole name, or by its first telling word. Several means we have to ask. Pure. */
export function suppliersIn<S extends { name: string; code: string | null }>(text: string, all: S[]): S[] {
  const said = ` ${nameKey(text)} `, code = text.toUpperCase().match(SUPPLIER_CODE)?.[0].replace("-", "");
  if (code) return all.filter(s => s.code?.toUpperCase().replace("-", "") === code);
  const whole = all.filter(s => said.includes(` ${nameKey(s.name)} `));
  // "Nova Systems" also contains "Nova": the longer name is the one that was meant.
  if (whole.length) return whole.filter(s => !whole.some(o => o !== s && nameKey(o.name) !== nameKey(s.name) && ` ${nameKey(o.name)} `.includes(` ${nameKey(s.name)} `)));
  return all.filter(s => { const w = nameKey(s.name).split(" ")[0]; return w.length >= 4 && said.includes(` ${w} `); });
}

type Filter = Record<string, unknown>;
/** Where every word appears in one of these fields, or failing that any of them. "a.b" looks inside a related record. */
export function wordFilters(words: string[], fields: string[]): Filter[] {
  const stem = (w: string) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  const one = (w: string): Filter => ({ OR: fields.map(f => { const leaf = { contains: stem(w), mode: "insensitive" }; return f.split(".").reduceRight<unknown>((v, k) => ({ [k]: v }), leaf) as Filter; }) });
  if (words.length === 0) return [];
  return words.length === 1 ? [one(words[0])] : [{ AND: words.map(one) }, { OR: words.map(one) }];
}
/** The tightest of those that finds something; null when nothing does. */
export async function narrow(words: string[], fields: string[], count: (f: Filter) => Promise<number>): Promise<Filter | null> {
  for (const f of wordFilters(words, fields)) if (await count(f)) return f;
  return null;
}
export const quoted = (words: string[]) => `"${words.join(" ")}"`;
