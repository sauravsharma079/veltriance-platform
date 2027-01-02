"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import type { Note } from "@/lib/step-times";
import type { JourneyItem, JourneyState, Lane } from "@/lib/requisition-journey";

// A request as a route. Each lane is whose part of the work it is, so where the line is shows who has the request now.

const LANES: [Lane, string][] = [["requester", "Requester"], ["reviewers", "Reviewers"], ["purchasing", "Purchasing"], ["supplier", "Supplier"]];
const SAID: Record<JourneyState, string> = { done: "Done", now: "In progress", next: "Not started", stopped: "Stopped" };
const GUTTER = 124, ROW = 90, EDGE = 26, MIN = 144, MAX = 250, R = 11;

function Stop({ state, slow }: { state: JourneyState; slow: boolean }) {
  return (
    <span aria-hidden="true" className={`relative flex size-[22px] shrink-0 items-center justify-center rounded-full ${state === "done" ? "bg-brand text-white" : state === "stopped" ? "bg-red-600 text-white" : state === "now" ? `border-[6px] bg-white ${slow ? "border-amber-500" : "border-brand"}` : "border-2 border-gray-300 bg-white"}`}>
      {state === "now" && <span className={`absolute -inset-1.5 rounded-full opacity-25 motion-safe:animate-ping ${slow ? "bg-amber-500" : "bg-brand"}`} />}
      {state === "done" && <Check className="size-3.5" strokeWidth={3} />}{state === "stopped" && <X className="size-3.5" strokeWidth={3} />}
    </span>
  );
}

export function RequestRoute({ items, notes, summary, small }: { items: JourneyItem[]; notes: Record<string, Note>; summary: string | null; small?: string }) {
  const frame = useRef<HTMLDivElement>(null), placed = useRef(false);
  const [room, setRoom] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  const columns: JourneyItem[][] = [];
  for (const i of items) { const last = columns[columns.length - 1]; if (last && i.stage && last[0].stage === i.stage) last.push(i); else columns.push([i]); }
  const laneOf = (i: JourneyItem): Lane => i.lane ?? "purchasing";
  const lanes = LANES.filter(([l]) => items.some(i => laneOf(i) === l)).map(([key, label]) => ({ key, label, rows: Math.max(...columns.map(c => c.filter(i => laneOf(i) === key).length)), here: items.some(i => laneOf(i) === key && i.state === "now") }));
  const tops = new Map<Lane, number>(); let height = 0;
  for (const l of lanes) { tops.set(l.key, height); height += l.rows * ROW + 12; }
  const wide = Math.min(MAX, Math.max(MIN, room ? (room - GUTTER - 8) / columns.length : 190)), width = GUTTER + columns.length * wide + 8;
  const x = (c: number) => GUTTER + c * wide + R + 4;
  const y = (col: JourneyItem[], i: JourneyItem) => tops.get(laneOf(i))! + EDGE + col.filter(o => laneOf(o) === laneOf(i)).indexOf(i) * ROW;
  const open = items.find(i => i.key === picked) ?? items.find(i => i.state === "now" && notes[i.key]?.slow) ?? items.find(i => i.state === "now") ?? items.find(i => i.state === "stopped") ?? items[items.length - 1];
  const nowAt = columns.findIndex(c => c.some(i => i.state === "now" || i.state === "stopped"));

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setRoom(e.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Where it doesn't all fit, start with the step that's under way in view.
  useEffect(() => {
    const el = frame.current;
    if (!el || !room || placed.current) return;
    placed.current = true;
    if (nowAt > 0) el.scrollLeft = GUTTER + nowAt * wide + wide / 2 - (room + GUTTER) / 2;
  }, [room, nowAt, wide]);

  const lines = columns.slice(0, -1).flatMap((from, c) => from.flatMap(a => columns[c + 1].map(b => {
    const x1 = x(c), x2 = x(c + 1), y1 = y(from, a), y2 = y(columns[c + 1], b), bend = x2 - 26, r = 9 * Math.sign(y2 - y1);
    return { key: `${a.key}>${b.key}`, on: a.state === "done" && b.state !== "next", d: y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${bend - 9}Q${bend} ${y1} ${bend} ${y1 + r}V${y2 - r}Q${bend} ${y2} ${bend + 9} ${y2}H${x2}` };
  }))).sort((a, b) => Number(a.on) - Number(b.on));

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      {summary && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-gray-200 px-5 py-3.5"><p className="text-sm font-medium text-gray-900">{summary}</p>{small && <p className="text-xs text-gray-500">{small}</p>}</div>}
      <div ref={frame} role="group" aria-label="Route of this request" tabIndex={0} className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
        <div className="relative" style={{ width, minWidth: "100%", height }}>
          {lanes.map((l, n) => (
            <div key={l.key} className={`absolute inset-x-0 ${n > 0 ? "border-t border-gray-100" : ""} ${l.here ? "bg-brand-soft" : ""}`} style={{ top: tops.get(l.key), height: l.rows * ROW + 12 }}>
              <div className={`sticky left-0 z-10 flex h-full flex-col border-r border-gray-100 px-5 pt-4 text-sm ${l.here ? "bg-brand-soft font-semibold text-brand" : "bg-white text-gray-500"}`} style={{ width: GUTTER - 8 }}>{l.label}{l.here && <span className="text-xs font-normal">{l.key === "reviewers" ? "have it now" : "has it now"}</span>}</div>
            </div>
          ))}
          <svg aria-hidden="true" width={width} height={height} className="absolute inset-0">{lines.map(l => <path key={l.key} d={l.d} fill="none" strokeLinecap="round" strokeWidth={l.on ? 3 : 2} strokeDasharray={l.on ? undefined : "1 7"} className={l.on ? "stroke-brand" : "stroke-gray-400"} />)}</svg>
          <ol>
            {columns.map((col, c) => col.map(i => (
              <li key={i.key} aria-current={i.state === "now" ? "step" : undefined} className="absolute" style={{ left: x(c) - R, top: y(col, i) - R, width: wide - 40 }}>
                <button type="button" aria-pressed={open.key === i.key} title={i.title} onClick={() => setPicked(i.key)} className="group block w-full rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
                  <Stop state={i.state} slow={!!notes[i.key]?.slow} />
                  <span className="sr-only">{SAID[i.state]}: </span>
                  <span className={`mt-1 line-clamp-2 text-sm leading-5 group-hover:text-brand ${open.key === i.key ? "font-semibold text-brand" : i.state === "next" ? "text-gray-600" : "font-medium text-gray-900"}`}>{i.title}</span>
                  {(notes[i.key] || i.holder) && <span className={`block truncate text-xs leading-4 ${notes[i.key]?.slow ? "font-medium text-amber-800" : "text-gray-500"}`}>{notes[i.key]?.brief ?? i.holder!.name}</span>}
                </button>
              </li>
            )))}
          </ol>
        </div>
      </div>
      <div aria-live="polite" className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2 border-t border-gray-200 px-5 py-4 text-sm">
        <div className="min-w-0 max-w-[75ch]">
          <p className="font-medium text-gray-900">{open.title}</p>
          <p className="break-words text-gray-600">{open.detail ?? (open.state === "next" ? "Starts once the steps before it are done" : SAID[open.state])}{notes[open.key] && `. ${notes[open.key].text.replace(/^./, c => c.toUpperCase())}`}</p>
          {notes[open.key]?.slow && <p className="text-amber-800">This is taking longer than it usually does here.</p>}
          {open.note && <p className="mt-1 break-words text-gray-600">{open.note}</p>}
          {open.quote && <p className="mt-1 break-words text-gray-700">“{open.quote}”</p>}
        </div>
        {open.href && <Link href={open.href} className="font-medium text-brand underline-offset-2 hover:underline">Open</Link>}
      </div>
    </div>
  );
}
