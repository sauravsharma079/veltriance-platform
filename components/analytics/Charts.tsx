"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { say } from "@/lib/analytics/build";
import type { Block, Shade, Unit } from "@/lib/analytics/types";
import { axis } from "@/lib/dashboard-numbers";

// The charts of the Analytics page. Each answers to a pointer, a finger and the keyboard, and has the same numbers as a table.

type Of<K extends Block["kind"]> = Extract<Block, { kind: K }>;
const SERIES = ["bg-asked", "bg-ordered"], SERIES_TIP = ["bg-asked-light", "bg-ordered-light"];
export const SHADE: Record<Shade, string> = { main: "bg-ordered", pale: "bg-ordered-pale", good: "bg-good", waiting: "bg-amber-600", bad: "bg-red-700", quiet: "bg-gray-400" };
/** With one series the strong blue is used, so a lone column never looks like the lighter half of a pair. */
const colour = (i: number, n: number, tip = false) => (tip ? SERIES_TIP : SERIES)[n === 1 ? 1 : i];

type Picks = Record<"category" | "department", Record<string, string>>;
export function Chart({ block, currency, picks }: { block: Block; currency: string; /** Where choosing a bar leads, when it narrows the report. */ picks: Picks }) {
  const show = (v: number | null, full = false) => say(v, block.unit, currency, full);
  return (
    <figure className="min-w-0">
      {block.kind === "columns" ? <Columns b={block} show={show} /> : block.kind === "lines" ? <Lines b={block} show={show} /> : block.kind === "bars" ? <Bars b={block} show={show} picks={picks} /> : block.kind === "parts" ? <Parts b={block} show={show} /> : <Heat b={block} show={show} />}
      <Table b={block} show={v => show(v, true)} />
    </figure>
  );
}
type Show = (v: number | null, full?: boolean) => string;

const Key = ({ names }: { names: string[] }) => names.length < 2 ? null : <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">{names.map((n, i) => <span key={n} className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2.5 rounded-sm ${colour(i, names.length)}`} />{n}</span>)}</div>;
const Tip = ({ head, rows, left }: { head: string; rows: { name?: string; value: string; c?: string }[]; left: boolean }) => (
  <span role="presentation" className={`pointer-events-none absolute top-0 z-10 w-max max-w-60 rounded-lg bg-ink px-3 py-2 text-left text-xs text-white shadow-lg ${left ? "right-full mr-1.5" : "left-full ml-1.5"}`}>
    <span className="block text-white/70">{head}</span>
    {rows.map((r, i) => <span key={i} className="mt-1 flex items-center gap-2">{r.c && <span className={`h-0.5 w-3 ${r.c}`} />}<b className="font-semibold">{r.value}</b>{r.name && <span className="text-white/75">{r.name}</span>}</span>)}
  </span>
);
/** Gridlines and their amounts. Counts never get half steps. */
function useScale(values: number[], unit: Unit) { const top = Math.max(...values, 0), ticks = axis(top).filter(t => unit !== "count" || Number.isInteger(t)); return { ticks, top: ticks.at(-1) || 1 }; }
function Plot({ ticks, top, show, children, labels }: { ticks: number[]; top: number; show: Show; children: ReactNode; labels: string[] }) {
  const every = Math.ceil(labels.length / 7);
  return (
    <div className="flex gap-3">
      <div aria-hidden="true" className="relative h-52 w-12 shrink-0 text-right text-xs text-gray-500">{ticks.map(t => <span key={t} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${(t / top) * 100}%` }}>{show(t)}</span>)}</div>
      <div className="min-w-0 flex-1">
        <div className="relative h-52">{ticks.map(t => <span key={t} aria-hidden="true" className={`absolute inset-x-0 h-px ${t === 0 ? "bg-gray-300" : "bg-gray-100"}`} style={{ bottom: `${(t / top) * 100}%` }} />)}{children}</div>
        <ol aria-hidden="true" className="mt-2 flex text-center text-xs leading-tight text-gray-500">{labels.map((l, i) => <li key={i} className={`min-w-0 flex-1 ${labels.length > 12 ? "overflow-visible whitespace-nowrap" : labels.length > 8 ? "flex justify-center whitespace-nowrap" : "break-words"}`}>{labels.length <= 8 ? l : labels.length <= 12 ? <span className={(labels.length - 1 - i) % 2 ? "max-sm:hidden" : ""}>{l}</span> : i % every === 0 ? <span className={(i / every) % 2 ? "max-sm:hidden" : ""}>{l}</span> : ""}</li>)}</ol>
      </div>
    </div>
  );
}

function Columns({ b, show }: { b: Of<"columns">; show: Show }) {
  const [on, setOn] = useState<number | null>(null), { ticks, top } = useScale(b.rows.flatMap(r => r.values), b.unit), n = b.series.length;
  return (
    <div onPointerLeave={() => setOn(null)}>
      <Key names={b.series} />
      <Plot ticks={ticks} top={top} show={show} labels={b.rows.map(r => r.label)}>
        <ol className="absolute inset-0 flex">
          {b.rows.map((r, i) => (
            <li key={r.label} tabIndex={0} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} aria-label={`${r.label}: ${r.values.map((v, k) => `${show(v, true)} ${b.series[k].toLowerCase()}`).join(", ")}`}
              className={`relative flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 rounded-t outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand ${on === i ? "bg-brand-soft/70" : ""}`}>
              {r.values.map((v, k) => <span key={k} className={`block rounded-t ${n === 1 ? "w-3/5 max-w-10" : "w-[34%] max-w-6"} ${colour(k, n)}`} style={{ height: v ? `max(3px, ${(v / top) * 100}%)` : 0 }} />)}
              {on === i && <Tip head={r.label} left={i >= b.rows.length / 2} rows={r.values.map((v, k) => ({ value: show(v, true), name: b.series[k].toLowerCase(), c: colour(k, n, true) }))} />}
            </li>
          ))}
        </ol>
      </Plot>
    </div>
  );
}

function Lines({ b, show }: { b: Of<"lines">; show: Show }) {
  const [on, setOn] = useState<number | null>(null), { ticks, top } = useScale(b.rows.flatMap(r => r.values.map(v => v ?? 0)), b.unit), n = b.rows.length;
  const x = (i: number) => ((i + 0.5) / n) * 100, y = (v: number) => 100 - (v / top) * 100;
  // This period is the strong line; the one before it is the lighter.
  const look = (k: number) => (k === 0 ? "stroke-ordered" : "stroke-asked"), dot = (k: number) => (k === 0 ? "bg-ordered" : "bg-asked"), tip = (k: number) => (k === 0 ? "bg-ordered-light" : "bg-asked-light");
  const path = (k: number) => b.rows.flatMap((r, i) => (r.values[k] == null ? [] : [`${x(i)} ${y(r.values[k]!)}`])), last = b.rows.findLastIndex(r => r.values[0] != null);
  return (
    <div onPointerLeave={() => setOn(null)}>
      {b.series.length > 1 && <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">{b.series.map((s, k) => <span key={s} className="flex items-center gap-1.5"><span aria-hidden="true" className={`h-0.5 w-4 ${dot(k)}`} />{s}</span>)}</div>}
      <Plot ticks={ticks} top={top} show={show} labels={b.rows.map(r => r.label)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
          {last > 0 && <path d={`M${x(0)} 100L${path(0).join("L")}L${x(last)} 100Z`} className="fill-brand-tint" opacity="0.55" />}
          {[...b.series.keys()].reverse().map(k => path(k).length > 1 && <path key={k} d={`M${path(k).join("L")}`} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={look(k)} />)}
        </svg>
        {last >= 0 && <span aria-hidden="true" className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-ordered ring-2 ring-white" style={{ left: `${x(last)}%`, bottom: `${((b.rows[last].values[0] ?? 0) / top) * 100}%` }} />}
        <ol className="absolute inset-0 flex">
          {b.rows.map((r, i) => (
            <li key={i} tabIndex={0} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} aria-label={`Week of ${r.label}: ${r.values.map((v, k) => (v == null ? "" : `${show(v, true)} ${b.series[k].toLowerCase()}`)).filter(Boolean).join(", ")}`} className="relative h-full min-w-0 flex-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-brand">
              {on === i && <><span className="absolute inset-y-0 left-1/2 w-px bg-gray-300" />{r.values.map((v, k) => v != null && <span key={k} className={`absolute left-1/2 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-white ${dot(k)}`} style={{ bottom: `${(v / top) * 100}%` }} />)}<Tip head={`Week of ${r.label}`} left={i >= n / 2} rows={r.values.flatMap((v, k) => (v == null ? [] : [{ value: show(v, true), name: b.series[k].toLowerCase(), c: tip(k) }]))} /></>}
            </li>
          ))}
        </ol>
      </Plot>
    </div>
  );
}

function Bars({ b, show, picks }: { b: Of<"bars">; show: Show; picks: Picks }) {
  const top = b.unit === "percent" ? 100 : Math.max(...b.rows.map(r => r.value), 1);
  return (
    <ul className="space-y-1">
      {b.rows.map(r => {
        const body = <><span className="flex items-baseline justify-between gap-4 text-sm"><span className="min-w-0 truncate text-gray-700 group-hover:text-brand">{r.label}</span><span className="shrink-0 font-medium text-gray-900">{show(r.value)}{r.note && <span className="ml-2 inline-block min-w-9 text-right text-xs font-normal text-gray-500">{r.note}</span>}</span></span><span aria-hidden="true" className="mt-1 block h-2.5 rounded-r bg-gray-100">{r.value > 0 && <span className="block h-full rounded-r bg-ordered transition-colors group-hover:bg-brand-hover" style={{ width: `${Math.max(1, (r.value / top) * 100)}%` }} />}</span></>;
        const to = r.href ?? (r.pick && picks[r.pick.filter][r.pick.value]), title = `${r.label}: ${show(r.value, true)}${r.pick && !r.href ? ". Show only this" : ""}`;
        return <li key={`${r.label}${r.href ?? ""}`} title={title}>{to ? <Link href={to} scroll={!r.pick} className="group -mx-2 block rounded-lg px-2 py-1.5 transition-colors hover:bg-brand-soft">{body}</Link> : <span className="-mx-2 block px-2 py-1.5">{body}</span>}</li>;
      })}
    </ul>
  );
}

function Parts({ b, show }: { b: Of<"parts">; show: Show }) {
  const [on, setOn] = useState<number | null>(null), total = b.rows.reduce((n, r) => n + r.value, 0) || 1, share = (v: number) => `${Math.round((v / total) * 100)}%`;
  return (
    <div onPointerLeave={() => setOn(null)}>
      <div aria-hidden="true" className="flex h-9 gap-0.5 overflow-hidden rounded-lg">{b.rows.map((r, i) => r.value > 0 && <span key={r.label} onPointerEnter={() => setOn(i)} title={`${r.label}: ${show(r.value, true)}, ${share(r.value)}`} className={`h-full min-w-1 transition-opacity ${SHADE[r.shade]} ${on !== null && on !== i ? "opacity-40" : ""}`} style={{ flexGrow: r.value }} />)}</div>
      <ul className="mt-4 space-y-1">{b.rows.map((r, i) => <li key={r.label} onPointerEnter={() => setOn(i)} className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm ${on === i ? "bg-brand-soft" : ""}`}><span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${SHADE[r.shade]}`} /><span className="min-w-0 flex-1 text-gray-700">{r.label}</span><span className="font-medium text-gray-900">{show(r.value)}</span><span className="w-10 text-right text-xs text-gray-500">{share(r.value)}</span></li>)}</ul>
    </div>
  );
}

/** Five strengths of one blue. Dark enough cells get white figures. */
const HEAT = ["bg-gray-50 text-gray-500", "bg-heat-1 text-gray-900", "bg-heat-2 text-gray-900", "bg-heat-3 text-gray-900", "bg-heat-4 text-white", "bg-heat-5 text-white"];
export const heatStep = (v: number, top: number) => (v <= 0 ? 0 : Math.min(5, Math.max(1, Math.ceil((v / top) * 5))));
function Heat({ b, show }: { b: Of<"heat">; show: Show }) {
  const top = Math.max(...b.rows.flatMap(r => r.values), 1);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] table-fixed border-separate border-spacing-0.5 text-xs">
        <thead><tr><th scope="col" className="w-28 sm:w-48"><span className="sr-only">Category</span></th>{b.columns.map((c, i) => <th key={i} scope="col" className="pb-1 text-center font-medium text-gray-500">{c}</th>)}</tr></thead>
        <tbody>{b.rows.map(r => <tr key={r.label}><th scope="row" className="truncate pr-3 text-left text-sm font-normal text-gray-700" title={r.label}>{r.label}</th>{r.values.map((v, i) => <td key={i} title={`${r.label}, ${b.columns[i]}: ${show(v, true)}`} className={`h-9 rounded px-1 text-center transition-shadow hover:ring-2 hover:ring-brand ${HEAT[heatStep(v, top)]}`}>{v ? show(v) : "–"}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Table({ b, show }: { b: Block; show: Show }) {
  if (b.kind === "heat") return null; // it is one already
  const heads = b.kind === "bars" || b.kind === "parts" ? ["Amount"] : b.series, rows = b.kind === "bars" || b.kind === "parts" ? b.rows.map(r => ({ label: r.label, values: [r.value] as (number | null)[] })) : b.rows;
  const first = b.kind === "lines" ? "Week of" : "", name = b.unit === "money" ? heads : heads.map(h => (h === "Amount" ? (b.unit === "count" ? "Number" : b.unit === "days" ? "Time" : "Share") : h));
  return (
    <details className="mt-4 print:hidden">
      <summary className="w-fit cursor-pointer text-xs font-medium text-brand underline-offset-2 hover:underline">Show as a table</summary>
      <div className="mt-3 max-h-72 overflow-auto"><table className="w-full max-w-lg text-left text-sm"><thead><tr className="border-b border-gray-200 text-xs text-gray-500"><th className="py-1.5 font-medium">{first || <span className="sr-only">Name</span>}</th>{name.map(h => <th key={h} className="py-1.5 pl-3 text-right font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-gray-100 text-gray-700"><td className="py-1.5">{r.label}</td>{r.values.map((v, k) => <td key={k} className="py-1.5 pl-3 text-right">{v === null ? "" : show(v)}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}
