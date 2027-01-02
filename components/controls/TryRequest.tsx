"use client";

import { useState } from "react";
import { Err, Field, field, secondary } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { request } from "@/lib/request";

type Answer = { blocked: string | null; steps: { title: string; detail?: string }[]; flags: string[]; notes: string[] };
type Option = { id: string; name: string };

/** Runs a made-up request through the real rules. Nothing is saved. */
export function TryRequest({ currency, categories, departments, costCentres, suppliers }: { currency: string; categories: string[]; departments: string[]; costCentres: string[]; suppliers: Option[] }) {
  const [f, setF] = useState({ amount: "", currency, category: "", supplierId: "", department: "", costCenter: "", kind: "goods" }), [out, setOut] = useState<Answer | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setOut(null); };
  async function go(e: { preventDefault: () => void }) {
    e.preventDefault(); setBusy(true); setError(null); setOut(null);
    try {
      const r = await request("/api/policies/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, service: f.kind === "service", amount: Number(f.amount.replace(/[,\s]/g, "")) }) }), d = await r.json().catch(() => null);
      if (r.ok && d) setOut(d); else setError(d?.error ?? "That didn't work. Please try again.");
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    setBusy(false);
  }
  const pick = (label: string, k: "category" | "department" | "costCenter", all: string[], none: string) => all.length > 0 && <Field label={label}><select value={f[k]} onChange={set(k)} className={field}><option value="">{none}</option>{all.map(c => <option key={c}>{c}</option>)}</select></Field>;
  return (
    <section>
      <h2 className="text-base font-semibold text-gray-900">Try a request</h2>
      <p className="mt-1 text-sm text-gray-600">See what your rules and budgets would do if you asked for something. Nothing is saved.</p>
      <form onSubmit={go} className="mt-4 space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3"><Field label="Amount"><input inputMode="decimal" value={f.amount} onChange={set("amount")} className={field} /></Field><Field label="Currency"><input value={f.currency} maxLength={3} onChange={e => set("currency")({ target: { value: e.target.value.toUpperCase() } })} className={field} /></Field></div>
        <Field label="What it is"><select value={f.kind} onChange={set("kind")} className={field}><option value="goods">Goods</option><option value="service">A service</option></select></Field>
        {pick("Category", "category", categories, "None")}
        <Field label="Supplier"><select value={f.supplierId} onChange={set("supplierId")} className={field}><option value="">None chosen</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        {pick("Department", "department", departments, "None")}{pick("Cost centre", "costCenter", costCentres, "None")}
        <button disabled={busy} className={secondary}>{busy ? "Checking…" : "See what happens"}</button>
      </form>
      <Err>{error}</Err>
      <div aria-live="polite">
        {out && <div className="mt-5 border-t border-gray-200 pt-4">
          {out.blocked ? <Warn as="p">It couldn&apos;t be submitted. {out.blocked}</Warn> : <ol className="space-y-2.5 text-sm">{out.steps.map((s, i) => <li key={i} className="flex gap-3"><span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-medium text-brand">{i + 1}</span><span className="min-w-0"><span className="font-medium text-gray-900">{s.title}</span>{s.detail && <span className="block text-gray-500">{s.detail}</span>}</span></li>)}</ol>}
          {out.flags.length > 0 && <ul className="mt-4 space-y-2">{out.flags.map(x => <Warn key={x}>{x}</Warn>)}</ul>}
          {!out.blocked && out.notes.map(x => <p key={x} className="mt-3 text-sm text-gray-600">{x}</p>)}
        </div>}
      </div>
    </section>
  );
}
