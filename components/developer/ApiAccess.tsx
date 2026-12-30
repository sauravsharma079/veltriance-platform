"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Code } from "@/components/developer/Code";
import { Confirm, Empty, Head, Tick, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { SCOPES } from "@/lib/settings-words";

export type Client = { id: string; name: string; description: string | null; clientId: string; scopes: string[]; active: boolean; lastUsed: string | null };
type Secret = { name: string; clientId: string; secret: string };

export function ApiAccess({ clients }: { clients: Client[] }) {
  const [adding, setAdding] = useState(false), [secret, setSecret] = useState<Secret | null>(null), [open, setOpen] = useState<string | null>(null);
  return (
    <section>
      <Head title="Connected systems" note="Give each system its own access, so you can switch one off without touching the others."><button onClick={() => { setAdding(true); setSecret(null); }} className={primary}>Add a system</button></Head>
      {secret && <div role="status" className="mb-5 rounded-xl border border-brand/25 bg-white p-5"><h3 className="text-base font-semibold text-gray-900">Copy the secret for {secret.name} now</h3><p className="mt-1 text-sm text-gray-600">It isn&apos;t shown again. Keep it somewhere safe, and never in an email or in code.</p><p className="mt-4 text-sm text-gray-600">Client ID</p><Code text={secret.clientId} /><p className="mt-3 text-sm text-gray-600">Client secret</p><Code text={secret.secret} /><button onClick={() => setSecret(null)} className={`${secondary} mt-4`}>I&apos;ve saved it</button></div>}
      {adding && <AddClient onClose={() => setAdding(false)} onMade={s => { setSecret(s); setAdding(false); }} />}
      {clients.length === 0 ? <Empty>Nothing is connected yet.</Empty> : <ul className={`${card} divide-y divide-gray-100`}>{clients.map(c => (
        <li key={c.id} className="px-5 py-4">
          <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{c.name}</span>{!c.active && <TonePill label="Off" tone="quiet" />}</p><p className="mt-0.5 break-words text-sm text-gray-600">{c.lastUsed ? `Last used ${c.lastUsed}` : "Never used"}{c.description && `. ${c.description}`}</p></div><button onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id} aria-label={`Open ${c.name}`} className={textButton}>{open === c.id ? "Close" : "Open"}</button></div>
          {open === c.id && <Detail c={c} onSecret={s => { setSecret(s); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}
        </li>))}</ul>}
    </section>
  );
}

function Detail({ c, onSecret }: { c: Client; onSecret: (s: Secret) => void }) {
  const { run, error, busy } = useAction(), url = `/api/admin/api-clients/${c.id}`, [asking, setAsking] = useState(false);
  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      <p className="text-sm text-gray-600">Client ID</p><Code text={c.clientId} />
      <p className="mt-4 text-sm text-gray-600">What it may do</p><ul className="mt-1 text-sm text-gray-900">{c.scopes.map(s => <li key={s}>{SCOPES[s] ?? `${s} (no longer does anything)`}</li>)}</ul>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
        <button disabled={busy} onClick={() => run("toggle", { url, method: "PATCH", body: { active: !c.active } })} className={textButton}>{c.active ? "Switch off" : "Switch on"}</button>
        {asking ? <div className="w-full rounded-lg border border-gray-200 p-4"><p className="text-sm text-gray-900">{c.name} stops working at once, until it&apos;s given the new secret.</p><div className="mt-3 flex gap-2.5"><button disabled={busy} onClick={async () => { const r = await run("secret", { url, method: "PATCH", body: { rotate_secret: true } }); if (r) { setAsking(false); onSecret({ name: c.name, clientId: c.clientId, secret: String(r.client_secret) }); } }} className={primary}>{busy ? "Working…" : "Make a new secret"}</button><button disabled={busy} onClick={() => setAsking(false)} className={secondary}>Cancel</button></div></div>
          : <button disabled={busy} onClick={() => setAsking(true)} className={textButton}>Replace the secret</button>}
        <Confirm label="Delete" question={`Delete ${c.name}? It stops working at once.`} yes="Delete" call={{ url, method: "DELETE" }} />
      </div>
      <Err>{error}</Err>
    </div>
  );
}

function AddClient({ onClose, onMade }: { onClose: () => void; onMade: (s: Secret) => void }) {
  const { run, error, busy } = useAction(), [name, setName] = useState(""), [description, setDescription] = useState(""), [scopes, setScopes] = useState<string[]>([]);
  return (
    <form onSubmit={async e => { e.preventDefault(); const r = await run("add", { url: "/api/admin/api-clients", body: { name, description: description.trim(), scopes } }); if (r) onMade({ name: name.trim(), clientId: String(r.client_id), secret: String(r.client_secret) }); }} className={`${card} mb-5 p-5`}>
      <h3 className="text-base font-semibold text-gray-900">Add a system</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2"><Field label="Name"><input value={name} maxLength={80} placeholder="SAP" onChange={e => setName(e.target.value)} className={field} /></Field><Field label="What it's for (optional)"><input value={description} maxLength={200} onChange={e => setDescription(e.target.value)} className={field} /></Field></div>
      <fieldset className="mt-5"><legend className="text-sm text-gray-600">What it may do. Choose only what it needs.</legend><div className="mt-2 grid gap-2.5 sm:grid-cols-2">{Object.entries(SCOPES).map(([s, label]) => <Tick key={s} checked={scopes.includes(s)} onChange={v => setScopes(v ? [...scopes, s] : scopes.filter(x => x !== s))}>{label}</Tick>)}</div></fieldset>
      <Err>{error}</Err>
      <div className="mt-5 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add system"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
