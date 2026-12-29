"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import type { ConfigField } from "@/lib/integrations-catalog";

/** Set up, test, replace or remove one connection. Saved details are never shown again. */
export function ConnectSystem({ id, itemKey, name, fields }: { id: string | null; itemKey: string; name: string; fields: ConfigField[] }) {
  const { run, error, setError, busy, sending } = useAction();
  const [open, setOpen] = useState(false), [sure, setSure] = useState(false);
  const [config, setConfig] = useState<Record<string, string>>({});
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const reset = () => { setOpen(false); setConfig({}); setTest(null); setError(null); };
  const check = async () => { setTest(null); const r = await run("test", { url: "/api/integrations/test", body: { key: itemKey, config } }); if (r) setTest(r as never); };
  const tested = test && <p role={test.ok ? "status" : "alert"} className={`mt-3 text-sm ${test.ok ? "text-moss" : "text-red-700"}`}>{test.message}</p>;

  if (!open) return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {fields.length > 0 && <button disabled={busy} onClick={() => { setTest(null); setOpen(true); }} className={textButton}>{id ? "Replace details" : "Set up"}</button>}
        {id && fields.length > 0 && <button disabled={busy} onClick={check} className={textButton}>{sending === "test" ? "Testing…" : "Test connection"}</button>}
        {id && (sure ? <span className="flex gap-3"><button disabled={busy} onClick={async () => { if (await run("remove", { url: `/api/integrations/${id}`, method: "DELETE" })) setSure(false); }} className={`${textButton} !text-red-700`}>Yes, remove it</button><button disabled={busy} onClick={() => setSure(false)} className={`${textButton} !text-gray-500`}>Keep it</button></span>
          : <button disabled={busy} onClick={() => setSure(true)} className={`${textButton} !text-gray-500`}>Remove</button>)}
      </div>
      {tested}<Err>{error}</Err>
    </div>
  );
  return (
    <form className="mt-4" onSubmit={async e => { e.preventDefault(); if (await run("save", { url: "/api/integrations", body: { key: itemKey, config } })) reset(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(f => <Field key={f.key} label={`${f.label}${f.required ? "" : " (optional)"}`} wide={f.type === "url"}><input type={f.type === "password" ? "password" : "text"} autoComplete="off" required={f.required} placeholder={f.type === "url" ? f.placeholder : undefined} value={config[f.key] ?? ""} onChange={e => { setConfig({ ...config, [f.key]: e.target.value }); setTest(null); }} className={field} /></Field>)}
      </div>
      <p className="mt-3 text-sm text-gray-600">Supplier records include bank details, so check that the address is {name}&apos;s and starts with https.</p>
      {tested}<Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} className={primary}>{sending === "save" ? "Saving…" : "Save"}</button>
        <button type="button" disabled={busy} onClick={check} className={secondary}>{sending === "test" ? "Testing…" : "Test connection"}</button>
        <button type="button" disabled={busy} onClick={reset} className={secondary}>Cancel</button>
      </div>
    </form>
  );
}
