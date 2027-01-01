"use client";

import { useState, type ReactNode } from "react";
import { Err, secondary, textButton } from "@/components/FormParts";
import { useAction, type Call } from "@/components/useAction";

export const card = "rounded-xl border border-gray-200 bg-white";
export const Empty = ({ children }: { children: ReactNode }) => <p className={`${card} px-5 py-8 text-center text-sm text-gray-600`}>{children}</p>;

export function Head({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0"><h2 className="text-lg font-semibold text-gray-900">{title}</h2>{note && <p className="mt-1 max-w-[62ch] text-sm text-gray-600">{note}</p>}</div>
      {children && <div className="flex flex-wrap gap-2.5">{children}</div>}
    </div>
  );
}

/** Something that can't be undone: asks once more, in place, and shows why if it's refused. */
export function Confirm({ label, about, question, yes, call, onDone }: { label: string; /** What it's about, where a list has many of these. */ about?: string; question: string; yes: string; call: Call; onDone?: () => void }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" aria-label={about ? `${label} ${about}` : undefined} onClick={() => setOpen(true)} className={`${textButton} !text-red-700`}>{label}</button>;
  return (
    <div className="w-full rounded-lg border border-red-200 bg-white p-4">
      <p className="text-sm text-gray-900">{question}</p>
      <Err>{error}</Err>
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} onClick={async () => { if (await run("yes", call)) { setOpen(false); onDone?.(); } }} className="h-9 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{busy ? "Working…" : yes}</button>
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={`${secondary} !h-9`}>Cancel</button>
      </div>
    </div>
  );
}

export const Tick = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label className="flex cursor-pointer items-start gap-2.5 text-sm text-gray-900"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand" /><span>{children}</span></label>
);

/** Several from a list: chosen ones as chips, the rest in a menu. */
export function Several({ label, all, chosen, onChange, add, gone }: { label: string; all: { id: string; name: string }[]; chosen: string[]; onChange: (v: string[]) => void; add: string; /** What to call one that is no longer in the list. */ gone?: (id: string) => string }) {
  const left = all.filter(o => !chosen.includes(o.id));
  return (
    <div className="text-sm text-gray-600">
      <span>{label}</span>
      {chosen.length > 0 && <ul className="mt-1.5 flex flex-wrap gap-1.5">{chosen.map(id => { const name = all.find(o => o.id === id)?.name ?? gone?.(id) ?? "Someone who has left"; return <li key={id} className="inline-flex items-center gap-1.5 rounded-md bg-brand-soft py-1 pl-2.5 pr-1 text-sm font-medium text-brand">{name}<button type="button" aria-label={`Remove ${name}`} onClick={() => onChange(chosen.filter(x => x !== id))} className="rounded px-1.5 text-brand hover:bg-white">×</button></li>; })}</ul>}
      <select aria-label={add} value="" onChange={e => { if (e.target.value) onChange([...chosen, e.target.value]); }} className="mt-1.5 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand"><option value="">{add}</option>{left.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
    </div>
  );
}
