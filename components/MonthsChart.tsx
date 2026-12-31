"use client";

import { useState } from "react";

type Bar = { label: string; year: number; asked: number; ordered: number; askedText: string; orderedText: string };

/** Requested beside ordered, month by month. Amounts arrive already written out, so the page and the browser can't format them differently. */
export function MonthsChart({ months, ticks }: { months: Bar[]; ticks: { value: number; text: string }[] }) {
  const [on, setOn] = useState<number | null>(null);
  const top = ticks[ticks.length - 1].value || 1, pct = (n: number) => `${(n / top) * 100}%`;
  const key = (color: string, text: string) => <span className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2.5 rounded-sm ${color}`} />{text}</span>;
  return (
    <figure>
      <div className="flex gap-5 text-xs text-gray-600">{key("bg-asked", "Requested")}{key("bg-ordered", "Ordered")}</div>
      <div className="mt-4 flex gap-3" onPointerLeave={() => setOn(null)}>
        <div aria-hidden="true" className="relative h-56 w-12 shrink-0 text-right text-xs text-gray-500">
          {ticks.map(t => <span key={t.value} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: pct(t.value) }}>{t.text}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-56">
            {ticks.map(t => <span key={t.value} aria-hidden="true" className={`absolute inset-x-0 h-px ${t.value === 0 ? "bg-gray-300" : "bg-gray-100"}`} style={{ bottom: pct(t.value) }} />)}
            <ol className="absolute inset-0 flex">
              {months.map((m, i) => (
                <li key={i} tabIndex={0} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}
                  aria-label={`${m.label} ${m.year}: ${m.askedText} requested, ${m.orderedText} ordered`}
                  className={`relative flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 rounded-t outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand ${on === i ? "bg-brand-soft/70" : ""}`}>
                  {([["bg-asked", m.asked], ["bg-ordered", m.ordered]] as const).map(([c, v]) => <span key={c} className={`block w-[34%] max-w-6 rounded-t ${c}`} style={{ height: v ? `max(3px, ${pct(v)})` : 0 }} />)}
                  {on === i && (
                    <span role="presentation" className={`pointer-events-none absolute top-0 z-10 w-max rounded-lg bg-ink px-3 py-2 text-left text-xs text-white shadow-lg ${i < months.length / 2 ? "left-full ml-1" : "right-full mr-1"}`}>
                      <span className="block text-white/70">{m.label} {m.year}</span>
                      <span className="mt-1 flex items-center gap-2"><span className="h-0.5 w-3 bg-asked-light" /><b className="font-semibold">{m.askedText}</b> <span className="text-white/75">requested</span></span>
                      <span className="mt-0.5 flex items-center gap-2"><span className="h-0.5 w-3 bg-ordered-light" /><b className="font-semibold">{m.orderedText}</b> <span className="text-white/75">ordered</span></span>
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </div>
          <ol aria-hidden="true" className="mt-2 flex text-center text-xs text-gray-500">{months.map((m, i) => <li key={i} className="min-w-0 flex-1 truncate">{m.label}</li>)}</ol>
        </div>
      </div>
      <details className="mt-4 text-sm">
        <summary className="w-fit cursor-pointer text-xs font-medium text-brand underline-offset-2 hover:underline">Show as a table</summary>
        <table className="mt-3 w-full max-w-md text-left text-sm tabular-nums">
          <thead><tr className="border-b border-gray-200 text-xs text-gray-500"><th className="py-1.5 font-medium">Month</th><th className="py-1.5 text-right font-medium">Requested</th><th className="py-1.5 text-right font-medium">Ordered</th></tr></thead>
          <tbody>{months.map((m, i) => <tr key={i} className="border-b border-gray-100 text-gray-700"><td className="py-1.5">{m.label} {m.year}</td><td className="py-1.5 text-right">{m.askedText}</td><td className="py-1.5 text-right">{m.orderedText}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
