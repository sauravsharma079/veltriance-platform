"use client";

import { useId, useState } from "react";
import { field, textButton } from "@/components/FormParts";
import { Several } from "@/components/settings/parts";
import { codeName, codeValue, FIELDS, FIELD_KEYS, type Condition, type FieldKey, type NameOf } from "@/lib/rule-conditions";

export type ChartChoice = { id: string; name: string; parts: { position: number; name: string; centre: boolean; options: { code: string; label: string }[] }[] };
export type Choices = Record<FieldKey, { value: string; label: string }[]> & { charts: ChartChoice[] };
/** Past this many, scrolling a menu is slower than typing a few letters. */
const MENU = 25, CODES = 100, SHOWN = 30;
export const nameIn = (choices: Choices): NameOf => (f, v) => f === "part" || f === "partCode" ? codeName(choices.charts, v, f) : choices[f].find(o => o.value.toLowerCase() === v.toLowerCase())?.label ?? (f === "requester" ? "someone who has left" : f === "supplier" || f === "chart" ? "one that's gone" : f === "code" ? v.split("|").slice(2).join("|") || v : v);

/** When a rule applies: every line has to hold, and any one of its values is enough. */
export function Conditions({ value, onChange, choices }: { value: Condition[]; onChange: (v: Condition[]) => void; choices: Choices }) {
  const change = (i: number, c: Partial<Condition>) => onChange(value.map((x, j) => (j === i ? { ...x, ...c } : x)));
  // A chart's own codes are chosen with the chart, so they aren't offered a second time on their own.
  const inChart = (k: FieldKey) => choices.charts.length > 0 && (k === "code" || (k === "costCenter" && choices.charts.every(c => c.parts.some(p => p.centre))));
  const offered = FIELD_KEYS.filter(k => choices[k].length > 0 && !inChart(k)), unused = offered.filter(k => !value.some(c => c.field === k));
  return (
    <div>
      {value.length > 0 && <ol className="space-y-3">{value.map((c, i) => (
        <li key={i} className="rounded-lg border border-gray-200 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={`What condition ${i + 1} looks at`} value={c.field} onChange={e => change(i, { field: e.target.value as FieldKey, values: [], codes: undefined })} className={`${field} !mt-0 !w-auto min-w-44`}>{[...new Set([c.field, ...offered])].map(k => <option key={k} value={k}>{FIELDS[k].label}</option>)}</select>
            <select aria-label={`How condition ${i + 1} compares`} value={c.not ? "not" : "is"} onChange={e => change(i, { not: e.target.value === "not" })} className={`${field} !mt-0 !w-auto`}><option value="is">is any of</option><option value="not">is none of</option></select>
            <button type="button" aria-label={`Remove condition ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))} className={`${textButton} ml-auto`}>Remove</button>
          </div>
          <div className="mt-3">{c.field === "chart" ? <Charts condition={c} charts={choices.charts} onChange={x => change(i, x)} /> : choices[c.field].length > MENU ? <Search what={FIELDS[c.field].many} options={choices[c.field]} name={v => nameIn(choices)(c.field, v)} chosen={c.values} onChange={values => change(i, { values })} />
            : <Several label={`Which ${FIELDS[c.field].many}`} add="Choose one" all={choices[c.field].map(o => ({ id: o.value, name: o.label }))} chosen={c.values} onChange={values => change(i, { values })} gone={v => nameIn(choices)(c.field, v)} />}</div>
        </li>
      ))}</ol>}
      {value.length < 10 && offered.length > 0 && <button type="button" onClick={() => onChange([...value, { field: unused[0] ?? offered[0], not: false, values: [] }])} className={`${textButton} ${value.length ? "mt-3" : ""}`}>Add a condition</button>}
      {value.length > 1 && <p className="mt-2 text-sm text-gray-600">All of these have to be true.</p>}
    </div>
  );
}

/** The chart of accounts from a menu, then which of its cost centres, accounts and other codes. Leaving a part alone means any of them. */
function Charts({ condition: c, charts, onChange }: { condition: Condition; charts: ChartChoice[]; onChange: (c: Partial<Condition>) => void }) {
  const codes = c.codes ?? [], left = charts.filter(x => !c.values.includes(x.id)), name = (id: string) => charts.find(x => x.id === id)?.name ?? "A chart that's gone";
  const set = (chart: string, position: number, next: string[]) => { const at = codeValue(chart, position, ""); onChange({ codes: [...codes.filter(v => !v.startsWith(at)), ...next.map(x => codeValue(chart, position, x))] }); };
  return (
    <div className="space-y-4">
      {c.values.map((id, n) => { const chart = charts.find(x => x.id === id); return (
        <div key={id} className={n ? "border-t border-gray-200 pt-4" : ""}>
          <div className="flex items-end gap-3">
            <label className="min-w-0 flex-1 text-sm text-gray-600">Chart of accounts
              <select value={id} onChange={e => onChange({ values: c.values.map(v => (v === id ? e.target.value : v)), codes: codes.filter(v => !v.startsWith(`${id}|`)) })} className={field}><option value={id}>{name(id)}</option>{left.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            {c.values.length > 1 && <button type="button" aria-label={`Remove ${name(id)}`} onClick={() => onChange({ values: c.values.filter(v => v !== id), codes: codes.filter(v => !v.startsWith(`${id}|`)) })} className={`${textButton} pb-2`}>Remove</button>}
          </div>
          {chart && chart.parts.length > 0 && <div className="mt-3 grid gap-3 sm:grid-cols-2">{chart.parts.map(p => {
            const at = codeValue(id, p.position, ""), chosen = codes.filter(v => v.startsWith(at)).map(v => v.slice(at.length)), call = (v: string) => codeName(charts, at + v, "partCode");
            return p.options.length > CODES ? <Search key={p.position} what={p.name} label={p.name} options={p.options.map(o => ({ value: o.code, label: call(o.code) }))} name={call} chosen={chosen} onChange={v => set(id, p.position, v)} />
              : <Several key={p.position} label={p.name} add={`${chosen.length ? "Or another" : "Any"} ${p.name.replace(/\b[A-Z](?=[a-z])/g, x => x.toLowerCase())}`} all={p.options.map(o => ({ id: o.code, name: call(o.code) }))} chosen={chosen} onChange={v => set(id, p.position, v)} gone={call} />;
          })}</div>}
        </div>); })}
      {left.length > 0 && (c.values.length === 0
        ? <label className="block text-sm text-gray-600">Chart of accounts<select value="" onChange={e => { if (e.target.value) onChange({ values: [e.target.value] }); }} className={field}><option value="">Choose a chart of accounts</option>{left.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        : <select aria-label="Add another chart of accounts" value="" onChange={e => { if (e.target.value) onChange({ values: [...c.values, e.target.value] }); }} className={`${field} !mt-0`}><option value="">Add another chart of accounts</option>{left.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>)}
      {c.codes && c.codes.length > 0 && <p className="text-sm text-gray-600">One item on the request has to match all of this together.</p>}
    </div>
  );
}

/** For lists too long for a menu, such as suppliers and account codes. */
function Search({ what, label, options, name, chosen, onChange }: { what: string; label?: string; options: { value: string; label: string }[]; name: (v: string) => string; chosen: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState(""), id = useId(), w = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = w.length ? options.filter(o => !chosen.includes(o.value) && w.every(x => o.label.toLowerCase().includes(x))) : [];
  return (
    <div className="text-sm text-gray-600">
      <label htmlFor={id}>{label ?? `Which ${what}`}</label>
      {chosen.length > 0 && <ul className="mt-1.5 flex flex-wrap gap-1.5">{chosen.map(v => <li key={v} className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-brand-soft py-1 pl-2.5 pr-1 text-sm font-medium text-brand"><span className="min-w-0 break-words">{name(v)}</span><button type="button" aria-label={`Remove ${name(v)}`} onClick={() => onChange(chosen.filter(x => x !== v))} className="rounded px-1.5 text-brand hover:bg-white">×</button></li>)}</ul>}
      <input id={id} type="search" value={q} autoComplete="off" placeholder="Type to search" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (found[0]) { onChange([...chosen, found[0].value]); setQ(""); } } }} className={`${field} !mt-1.5`} />
      {w.length > 0 && <ul className="mt-1.5 max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">{found.slice(0, SHOWN).map(o => <li key={o.value}><button type="button" onClick={() => { onChange([...chosen, o.value]); setQ(""); }} className="w-full px-3 py-2 text-left text-gray-900 hover:bg-brand-soft">{o.label}</button></li>)}{found.length === 0 && <li className="px-3 py-2">Nothing matches that.</li>}{found.length > SHOWN && <li className="px-3 py-2">And {found.length - SHOWN} more. Type a little more to narrow it down.</li>}</ul>}
    </div>
  );
}
