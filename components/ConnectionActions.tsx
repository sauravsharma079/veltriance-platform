"use client";

import { useState } from "react";
import { Err, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import type { ConfigField } from "@/lib/integrations-catalog";

type Told = { ok: boolean; message: string };
const Answer = ({ told }: { told: Told | null }) => told && <p role={told.ok ? "status" : "alert"} className={`mt-3 text-sm ${told.ok ? "text-good" : "text-red-700"}`}>{told.message}</p>;

/** Test, pause or remove a connection that's there. */
export function ConnectionButtons({ id, itemKey, name, paused, chat }: { id: string; itemKey: string; name: string; paused: boolean; chat: boolean }) {
  const { run, error, busy, sending } = useAction();
  const [sure, setSure] = useState(false), [told, setTold] = useState<Told | null>(null);
  const test = async () => { setTold(null); const r = await run("test", { url: "/api/integrations/test", body: { key: itemKey, config: {} } }); if (r) setTold(r as never); };
  const pause = () => { setTold(null); return run("pause", { url: `/api/integrations/${id}`, method: "PATCH", body: { status: paused ? "CONNECTED" : "PAUSED" } }); };
  return (
    <div className="w-full sm:w-auto sm:max-w-sm">
      {sure ? (
        <div className="rounded-xl border border-red-200 bg-white p-4 text-sm">
          <p className="text-gray-700">{chat ? "Nothing more is posted there." : `Nothing more is sent, and we forget what ${name} already has. Records that are there stay there.`}</p>
          <div className="mt-3 flex gap-4"><button disabled={busy} onClick={async () => { if (await run("remove", { url: `/api/integrations/${id}`, method: "DELETE" })) setSure(false); }} className={`${textButton} !text-red-700`}>{sending === "remove" ? "Removing…" : "Yes, remove it"}</button><button disabled={busy} onClick={() => setSure(false)} className={`${textButton} !text-gray-500`}>Keep it</button></div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
          <button disabled={busy} onClick={test} className={secondary}>{sending === "test" ? "Testing…" : chat ? "Send a test message" : "Test connection"}</button>
          <button disabled={busy} onClick={pause} className={secondary}>{paused ? "Resume" : "Pause"}</button>
          <button disabled={busy} onClick={() => setSure(true)} className={`${textButton} !text-gray-500`}>Remove</button>
        </div>
      )}
      <Answer told={told} /><Err>{error}</Err>
    </div>
  );
}

/** Connect, or change the details. Saved passwords are never shown, and stay as they are when left empty. */
export function ConnectionForm({ itemKey, name, fields, connected, saved, bank, chat }: { itemKey: string; name: string; fields: ConfigField[]; connected: boolean; saved: { values: Record<string, string>; secrets: string[] } | null; bank: boolean; chat: boolean }) {
  const { run, error, setError, busy, sending } = useAction();
  const [open, setOpen] = useState(!connected), [config, setConfig] = useState<Record<string, string>>(saved?.values ?? {});
  const [told, setTold] = useState<Told | null>(null);
  const set = (k: string, v: string) => { setConfig({ ...config, [k]: v }); setTold(null); };
  const test = async () => {
    setTold(null);
    const r = (await run("test", { url: "/api/integrations/test", body: { key: itemKey, config } })) as (Told & { replaced?: Record<string, string> }) | null;
    if (r) { setTold(r); if (r.replaced) setConfig(c => ({ ...c, ...r.replaced })); }
  };
  if (!open) return <div className="mt-3 text-sm"><p className="text-gray-600">{chat ? "The address of the channel is saved and can't be read back." : "Saved. Passwords and keys can't be read back."}</p><button onClick={() => { setConfig(saved?.values ?? {}); setOpen(true); }} className={`mt-2 ${textButton}`}>Change details</button></div>;
  return (
    <form className="mt-4" onSubmit={async e => { e.preventDefault(); if (await run("save", { url: "/api/integrations", body: { key: itemKey, config } })) { setOpen(false); setTold(null); setConfig({}); } }}>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(f => {
          const kept = f.type === "password" && !!saved?.secrets.includes(f.key), help = kept ? "Saved. Leave empty to keep it" : f.helpText, hint = help ? `${f.key}-help` : undefined;
          return (
            <div key={f.key} className={`min-w-0 text-sm text-gray-600 ${f.type === "url" || fields.length === 1 ? "sm:col-span-2" : ""}`}>
              <label htmlFor={`c-${f.key}`}>{f.label}{f.required ? "" : " (optional)"}</label>
              {f.type === "choice" ? <select id={`c-${f.key}`} value={config[f.key] ?? ""} onChange={e => set(f.key, e.target.value)} aria-describedby={hint} className={field}>{f.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : <input id={`c-${f.key}`} type={f.type === "password" ? "password" : "text"} inputMode={f.type === "url" ? "url" : undefined} autoComplete={f.type === "password" ? "new-password" : "off"} spellCheck={false} required={f.required && !kept} placeholder={f.placeholder} value={config[f.key] ?? ""} onChange={e => set(f.key, e.target.value)} aria-describedby={hint} className={field} />}
              {help && <span id={hint} className="mt-1 block text-xs text-gray-500">{help}</span>}
            </div>
          );
        })}
      </div>
      {bank && <p className="mt-4 text-sm text-gray-600">Supplier records include bank details, so check that the address is {name}&apos;s and starts with https.</p>}
      <Answer told={told} /><Err>{error}</Err>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <button disabled={busy} className={primary}>{sending === "save" ? "Saving…" : connected ? "Save" : "Connect"}</button>
        <button type="button" disabled={busy} onClick={test} className={secondary}>{sending === "test" ? "Testing…" : chat ? "Send a test message" : "Test connection"}</button>
        {connected && <button type="button" disabled={busy} onClick={() => { setOpen(false); setTold(null); setError(null); }} className={secondary}>Cancel</button>}
      </div>
    </form>
  );
}

/** Keeps asking until everyone is there or nobody else gets through. One request can only run for so long. */
export function SendAll({ id, name, waiting }: { id: string; name: string; waiting: boolean }) {
  const { run, error, busy, sending } = useAction();
  const [told, setTold] = useState<Told | null>(null), [soFar, setSoFar] = useState(0);
  const go = async () => {
    setTold(null); setSoFar(0);
    for (let sent = 0; ;) {
      const r = (await run("all", { url: `/api/integrations/${id}/send` })) as { sent: number; failed: number; left: number; problem: string | null } | null;
      if (!r) return;
      sent += r.sent; setSoFar(sent);
      if (r.left > 0 && r.sent > 0) continue;
      return setTold(r.problem || r.left > 0 ? { ok: false, message: `${sent} sent, ${r.failed + r.left} not.${r.problem ? ` ${r.problem}` : ""}` } : { ok: true, message: sent ? `${sent} sent to ${name}.` : "Everything was there already." });
    }
  };
  return <div>{(waiting || busy) && <button disabled={busy} onClick={go} className={`mt-4 ${primary}`}>{sending === "all" ? soFar ? `Sending… ${soFar} so far` : "Sending…" : "Send them now"}</button>}<Answer told={told} /><Err>{error}</Err></div>;
}
