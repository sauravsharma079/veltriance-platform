"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Check, Circle, Maximize2, Minus, Play, Plus, Sparkles, Users, X } from "lucide-react";
import type { Holder, JourneyItem, JourneyState } from "@/lib/requisition-journey";

// A request's life drawn left to right. What happens side by side is stacked in one column.

const W = 212, H = 118, ACROSS = 40, DOWN = 14, PAD = 24, SMALLEST = 0.5, LARGEST = 1.4, READABLE = 0.86;
const STATE: Record<JourneyState, { label: string; pill: string; card: string; icon: typeof Check }> = {
  done: { label: "Done", pill: "bg-emerald-100 text-emerald-900", card: "border-gray-200 bg-white", icon: Check },
  now: { label: "In progress", pill: "bg-amber-100 text-amber-900", card: "border-brand-light/50 bg-brand-soft", icon: Play },
  next: { label: "Not started", pill: "bg-gray-100 text-gray-600", card: "border-gray-200 bg-white", icon: Circle },
  stopped: { label: "Stopped", pill: "bg-red-100 text-red-800", card: "border-red-200 bg-white", icon: X },
};
const ICON = { team: Users, supplier: Building2, auto: Sparkles };
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");

const Pill = ({ state }: { state: JourneyState }) => {
  const s = STATE[state], Icon = s.icon;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${s.pill}`}><Icon aria-hidden="true" className={`size-3 ${state === "now" ? "fill-current" : ""}`} strokeWidth={2.5} />{s.label}</span>;
};
function With({ holder }: { holder: Holder }) {
  const Icon = holder.kind === "person" ? null : ICON[holder.kind];
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-gray-600">
      <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[0.625rem] font-semibold text-brand">{Icon ? <Icon className="size-3" /> : initials(holder.name)}</span>
      <span className="truncate">{holder.name}</span>
    </span>
  );
}

export function WorkflowCanvas({ items }: { items: JourneyItem[] }) {
  const frame = useRef<HTMLDivElement>(null), drag = useRef<{ x: number; left: number } | null>(null), placed = useRef(false);
  const [room, setRoom] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null); // a zoom someone picked; otherwise it follows the window
  const [picked, setPicked] = useState<string | null>(null);

  const columns: JourneyItem[][] = [];
  for (const i of items) { const last = columns[columns.length - 1]; if (last && i.stage && last[0].stage === i.stage) last.push(i); else columns.push([i]); }
  const width = PAD * 2 + columns.length * W + (columns.length - 1) * ACROSS, height = PAD * 2 + Math.max(...columns.map(c => c.length * H + (c.length - 1) * DOWN));
  const left = (c: number) => PAD + c * (W + ACROSS), top = (r: number) => PAD + r * (H + DOWN);
  const fit = room ? Math.min(1, room / width) : 1, zoom = chosen ?? Math.max(fit, READABLE);
  const open = items.find(i => i.key === picked) ?? items.find(i => i.state === "now") ?? items.find(i => i.state === "stopped") ?? items[items.length - 1];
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
    if (nowAt > 0) el.scrollLeft = (PAD + nowAt * (W + ACROSS) + W / 2) * zoom - room / 2;
  }, [room, nowAt, zoom]);

  const step = (by: number) => setChosen(Math.min(LARGEST, Math.max(SMALLEST, Math.round((zoom + by) * 100) / 100)));
  const lines = columns.slice(0, -1).flatMap((from, c) => from.flatMap((a, i) => columns[c + 1].map((b, j) => {
    const x1 = left(c) + W, x2 = left(c + 1), y1 = top(i) + H / 2, y2 = top(j) + H / 2, mid = (x1 + x2) / 2, r = 8 * Math.sign(y2 - y1);
    return { key: `${a.key}>${b.key}`, on: a.state === "done" && b.state !== "next", d: y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${mid - 8}Q${mid} ${y1} ${mid} ${y1 + r}V${y2 - r}Q${mid} ${y2} ${mid + 8} ${y2}H${x2}` };
  }))).sort((a, b) => Number(a.on) - Number(b.on));
  const control = "flex size-8 items-center justify-center text-gray-600 transition-colors hover:bg-brand-soft hover:text-brand disabled:text-gray-300 disabled:hover:bg-transparent";

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="relative">
        <div ref={frame} role="group" aria-label="Workflow" tabIndex={0}
          onPointerDown={e => { if (e.pointerType !== "mouse" || (e.target as HTMLElement).closest("button")) return; drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => { if (drag.current) e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
          className={`overflow-x-auto bg-canvas bg-[radial-gradient(var(--color-gray-200)_1px,transparent_1px)] bg-[length:18px_18px] pb-10 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${room && width * zoom > room ? "cursor-grab active:cursor-grabbing" : ""}`}>
          <div style={{ width: width * zoom, height: height * zoom }}>
            <div className="relative origin-top-left" style={{ width, height, transform: `scale(${zoom})` }}>
              <svg aria-hidden="true" width={width} height={height} className="absolute inset-0">{lines.map(l => <path key={l.key} d={l.d} fill="none" strokeWidth={1.75} className={l.on ? "stroke-brand-light" : "stroke-gray-300"} />)}</svg>
              <ol>
                {columns.map((col, c) => col.map((i, r) => (
                  <li key={i.key} aria-current={i.state === "now" ? "step" : undefined} className="absolute" style={{ left: left(c), top: top(r), width: W, height: H }}>
                    <button type="button" aria-pressed={open.key === i.key} onClick={() => setPicked(i.key)}
                      className={`flex size-full select-none flex-col items-start rounded-xl border p-3.5 text-left transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${STATE[i.state].card} ${open.key === i.key ? "ring-2 ring-brand/40" : ""}`}>
                      <Pill state={i.state} />
                      <span className={`mt-2 line-clamp-2 break-words text-sm font-semibold leading-snug ${i.state === "next" ? "text-gray-600" : "text-gray-900"}`}>{i.title}</span>
                      {i.holder && <span className="mt-auto flex max-w-full pt-1.5"><With holder={i.holder} /></span>}
                    </button>
                  </li>
                )))}
              </ol>
            </div>
          </div>
        </div>
        <div className="absolute bottom-3 right-3 flex divide-x divide-gray-200 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoom <= SMALLEST} onClick={() => step(-0.15)} className={control}><Minus className="size-4" /></button>
          <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoom >= LARGEST} onClick={() => step(0.15)} className={control}><Plus className="size-4" /></button>
          <button type="button" aria-label="Fit everything" title="Fit everything" onClick={() => setChosen(Math.max(SMALLEST, fit))} className={control}><Maximize2 className="size-3.5" /></button>
        </div>
      </div>
      <div aria-live="polite" className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2 border-t border-gray-200 px-5 py-4 text-sm">
        <div className="min-w-0 max-w-[75ch]">
          <p className="font-medium text-gray-900">{open.title}</p>
          <p className="break-words text-gray-600">{open.detail ?? (open.state === "next" ? "Starts once the steps before it are done" : STATE[open.state].label)}</p>
          {open.quote && <p className="mt-1 break-words text-gray-700">“{open.quote}”</p>}
        </div>
        {open.href && <Link href={open.href} className="font-medium text-brand underline-offset-2 hover:underline">Open</Link>}
      </div>
    </div>
  );
}
