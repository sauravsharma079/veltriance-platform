"use client";

import { useState, type ReactNode } from "react";
import { CouldntLoad } from "@/components/LoadProblem";
import { Field, danger, field, primary, secondary } from "@/components/FormParts";

// What the pages suppliers open from an email are built from.

export const Shell = ({ children }: { children: ReactNode }) => <main className="min-h-screen bg-canvas"><div className="mx-auto max-w-3xl px-5 py-10">{children}<p className="mt-12 text-xs text-gray-500 print:hidden">Sent with Ocriwa</p></div></main>;
export const Gone = ({ what }: { what: string }) => <Shell><h1 className="text-2xl font-semibold text-gray-900">This link isn&apos;t valid any more</h1><p className="mt-2 text-sm text-gray-600">It may have been replaced by a newer one, or {what} is no longer open. Ask whoever sent it for a new link.</p></Shell>;
export const Waiting = ({ broken }: { broken: boolean }) => <Shell>{broken ? <CouldntLoad /> : <p role="status" className="text-sm text-gray-600">Loading…</p>}</Shell>;

const TONES = { good: "border-emerald-200 bg-emerald-50 text-emerald-950", bad: "border-red-200 bg-red-50 text-red-900", note: "border-gray-200 bg-white text-gray-700", hold: "border-amber-200 bg-amber-50 text-amber-950" };
export const Note = ({ tone, live, children }: { tone: keyof typeof TONES; live?: boolean; children: ReactNode }) => <p role={live ? (tone === "bad" ? "alert" : "status") : undefined} className={`mt-4 rounded-xl border px-4 py-3 text-sm ${TONES[tone]}`}>{children}</p>;

/** Saying no, in place: what happens, why, and a way back out. */
export function Decline({ label, title, note, question, needed, busy, onSend }: { label: string; title: string; note: string; question: string; /** They have to say why. */ needed?: boolean; busy: boolean; onSend: (reason: string) => void }) {
  const [open, setOpen] = useState(false), [why, setWhy] = useState("");
  if (!open) return <button type="button" disabled={busy} onClick={() => setOpen(true)} className={secondary}>{label}</button>;
  return (
    <section className="w-full rounded-xl border border-red-200 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      <p className="mt-1 text-sm text-gray-600">{note}</p>
      <div className="mt-4"><Field label={question}><textarea autoFocus rows={3} maxLength={1000} value={why} onChange={e => setWhy(e.target.value)} className={field} /></Field></div>
      <div className="mt-4 flex flex-wrap gap-2.5"><button type="button" disabled={busy || (needed && why.trim().length < 3)} onClick={() => onSend(why.trim())} className={danger}>{busy ? "Sending…" : label}</button><button type="button" disabled={busy} onClick={() => setOpen(false)} className={secondary}>Go back</button></div>
    </section>
  );
}
export { Field, field, primary, secondary };
