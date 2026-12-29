"use client";

import { useState, type ReactNode } from "react";
import { useAction, type Call } from "@/components/useAction";

export const field = "mt-1.5 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand";
export const primary = "h-10 rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50";
export const secondary = "h-10 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400 disabled:opacity-50";
export const danger = "h-10 rounded-lg bg-red-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50";
export const textButton = "text-sm font-medium text-brand underline-offset-2 hover:underline disabled:opacity-50";
export const Field = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => <label className={`block min-w-0 text-sm text-gray-600 ${wide ? "sm:col-span-2" : ""}`}>{label}{children}</label>;
export const Err = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="mt-3 text-sm text-red-700">{children}</p> : null);

/** A button for something serious enough to explain: it opens in place, asks why, and says what will happen. */
export function AskReason({ label, title, note, question = "Reason", submit, call, field: key = "reason", red, link }: { label: string; title: string; note?: string; question?: string; submit: string; call: Call; field?: string; red?: boolean; link?: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <button onClick={() => setOpen(true)} className={link ? `${textButton} ${red ? "!text-red-700" : ""}` : `${secondary} ${red ? "!text-red-700 hover:!border-red-300" : ""}`}>{label}</button>;
  const send = async () => { if (reason.trim().length < 3) return setError("Please write a few words"); if (await run("go", { ...call, body: { ...call.body, [key]: reason.trim() } })) { setOpen(false); setReason(""); } };
  return (
    <section className={`w-full rounded-xl border bg-white p-5 ${red ? "border-red-200" : "border-brand/25"}`}>
      <h3 className="text-base font-semibold text-gray-900">{title}</h3>
      {note && <p className="mt-1 text-sm text-gray-600">{note}</p>}
      <div className="mt-4"><Field label={question}><input autoFocus value={reason} maxLength={500} onChange={e => setReason(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !busy) send(); }} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} onClick={send} className={red ? danger : primary}>{busy ? "Saving…" : submit}</button>
        <button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button>
      </div>
    </section>
  );
}
