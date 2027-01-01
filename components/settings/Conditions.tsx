"use client";

import { useId, useState } from "react";
import { field, textButton } from "@/components/FormParts";
import { Several } from "@/components/settings/parts";
import { FIELDS, FIELD_KEYS, type Condition, type FieldKey } from "@/lib/rule-conditions";

export type Choices = Record<FieldKey, { value: string; label: string }[]>;
/** Past this many, scrolling a menu is slower than typing a few letters. */
const MENU = 25, SHOWN = 30;
export const nameIn = (choices: Choices) => (f: FieldKey, v: string) => choices[f].find(o => o.value.toLowerCase() === v.toLowerCase())?.label ?? (f === "requester" ? "someone who has left" : f === "supplier" || f === "chart" ? "one that's gone" : f === "code" ? v.split("|").slice(2).join("|") || v : v);

/** When a rule applies: every line has to hold, and any one of its values is enough. */
export function Conditions({ value, onChange, choices }: { value: Condition[]; onChange: (v: Condition[]) => void; choices: Choices }) {
  const change = (i: number, c: Partial<Condition>) => onChange(value.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const offered = FIELD_KEYS.filter(k => choices[k].length > 0), unused = offered.filter(k => !value.some(c => c.field === k));
  return (
    <div>
      {value.length > 0 && <ol className="space-y-3">{value.map((c, i) => (
        <li key={i} className="rounded-lg border border-gray-200 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={`What condition ${i + 1} looks at`} value={c.field} onChange={e => change(i, { field: e.target.value as FieldKey, values: [] })} className={`${field} !mt-0 !w-auto min-w-44`}>{[...new Set([c.field, ...offered])].map(k => <option key={k} value={k}>{FIELDS[k].label}</option>)}</select>
            <select aria-label={`How condition ${i + 1} compares`} value={c.not ? "not" : "is"} onChange={e => change(i, { not: e.target.value === "not" })} className={`${field} !mt-0 !w-auto`}><option value="is">is any of</option><option value="not">is none of</option></select>
            <button type="button" aria-label={`Remove condition ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))} className={`${textButton} ml-auto`}>Remove</button>
          </div>
          <div className="mt-3">{choices[c.field].length > MENU ? <Search what={FIELDS[c.field].many} options={choices[c.field]} name={v => nameIn(choices)(c.field, v)} chosen={c.values} onChange={values => change(i, { values })} />
            : <Several label={`Which ${FIELDS[c.field].many}`} add="Choose one" all={choices[c.field].map(o => ({ id: o.value, name: o.label }))} chosen={c.values} onChange={values => change(i, { values })} gone={v => nameIn(choices)(c.field, v)} />}</div>
        </li>
      ))}</ol>}
      {value.length < 10 && offered.length > 0 && <button type="button" onClick={() => onChange([...value, { field: unused[0] ?? offered[0], not: false, values: [] }])} className={`${textButton} ${value.length ? "mt-3" : ""}`}>Add a condition</button>}
      {value.length > 1 && <p className="mt-2 text-sm text-gray-600">All of these have to be true.</p>}
    </div>
  );
}

/** For lists too long for a menu, such as suppliers and account codes. */
function Search({ what, options, name, chosen, onChange }: { what: string; options: { value: string; label: string }[]; name: (v: string) => string; chosen: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState(""), id = useId(), w = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = w.length ? options.filter(o => !chosen.includes(o.value) && w.every(x => o.label.toLowerCase().includes(x))) : [];
  return (
    <div className="text-sm text-gray-600">
      <label htmlFor={id}>Which {what}</label>
      {chosen.length > 0 && <ul className="mt-1.5 flex flex-wrap gap-1.5">{chosen.map(v => <li key={v} className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-brand-soft py-1 pl-2.5 pr-1 text-sm font-medium text-brand"><span className="min-w-0 break-words">{name(v)}</span><button type="button" aria-label={`Remove ${name(v)}`} onClick={() => onChange(chosen.filter(x => x !== v))} className="rounded px-1.5 text-brand hover:bg-white">×</button></li>)}</ul>}
      <input id={id} type="search" value={q} autoComplete="off" placeholder="Type to search" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (found[0]) { onChange([...chosen, found[0].value]); setQ(""); } } }} className={`${field} !mt-1.5`} />
      {w.length > 0 && <ul className="mt-1.5 max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">{found.slice(0, SHOWN).map(o => <li key={o.value}><button type="button" onClick={() => { onChange([...chosen, o.value]); setQ(""); }} className="w-full px-3 py-2 text-left text-gray-900 hover:bg-brand-soft">{o.label}</button></li>)}{found.length === 0 && <li className="px-3 py-2">Nothing matches that.</li>}{found.length > SHOWN && <li className="px-3 py-2">And {found.length - SHOWN} more. Type a little more to narrow it down.</li>}</ul>}
    </div>
  );
}
