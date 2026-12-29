"use client";

import { useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { Err, Field, field, primary, secondary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { ALL_MODULES, MODULE_CATALOG, PLANS, type LicenseModuleKey } from "@/lib/license-catalog";

export function OperatorSignIn({ ready }: { ready: boolean }) {
  const { run, error, busy } = useAction();
  const [code, setCode] = useState("");
  return (
    <main className="flex min-h-screen items-center justify-center bg-ink px-4">
      <form onSubmit={e => { e.preventDefault(); run("in", { url: "/api/platform/session", body: { code } }); }} className="w-full max-w-sm rounded-2xl bg-white p-8">
        <BrandMark className="size-8" />
        <h1 className="mt-4 text-lg font-semibold text-gray-900">Manage workspaces</h1>
        {ready ? (
          <>
            <p className="mt-1 text-sm text-gray-600">For the Veltriance team only.</p>
            <div className="mt-5"><Field label="Access code"><input type="password" autoComplete="current-password" autoFocus required value={code} onChange={e => setCode(e.target.value)} className={field} /></Field></div>
            <Err>{error}</Err>
            <button disabled={busy} className={`mt-5 w-full ${primary}`}>{busy ? "Checking…" : "Continue"}</button>
          </>
        ) : <p className="mt-2 text-sm text-gray-600">This page isn&apos;t set up yet. Add PLATFORM_ADMIN_SECRET, at least 24 characters long, to the server&apos;s settings and redeploy.</p>}
      </form>
    </main>
  );
}

export function OperatorSignOut() {
  const { run, busy } = useAction();
  return <button disabled={busy} onClick={() => run("out", { url: "/api/platform/session", method: "DELETE" })} className="text-sm text-white/80 hover:text-white">Sign out</button>;
}

type Props = { slug: string; name: string; plan: string; modules: LicenseModuleKey[]; seatLimit: number | null; usersNow: number; endsOn: string; extendTo: string | null };

/** Extend a trial in one click, or change the plan, last day and user limit. */
export function LicenceControls({ slug, name, plan, modules, seatLimit, usersNow, endsOn, extendTo }: Props) {
  const { run, error, setError, busy, sending } = useAction();
  const start = { plan, modules, end: endsOn ? "date" : "none", date: endsOn, seats: seatLimit ? String(seatLimit) : "" };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(start);
  const url = `/api/platform/organizations/${slug}/license`;
  const close = () => { setOpen(false); setError(null); };

  // Leaving a trial never keeps the trial's end date by accident: it has to be chosen.
  const pickPlan = (p: string) => setF({ ...f, plan: p, modules: PLANS[p]?.modules ?? f.modules, ...(plan === "TRIAL" && (p === "TRIAL" ? { end: start.end, date: start.date } : f.plan === "TRIAL" ? { end: "", date: "" } : {})) });
  const passed = f.end === "date" && !!f.date && f.date < new Date().toISOString().slice(0, 10);

  async function save() {
    if (!f.end || (f.end === "date" && !f.date)) return setError("Choose the last day, or no end date");
    if (f.plan === "CUSTOM" && !f.modules.length) return setError("Choose at least one module");
    const seats = f.seats.trim() ? Number(f.seats) : null;
    if (seats !== null && !(Number.isInteger(seats) && seats > 0)) return setError("The user limit must be a whole number, or empty for no limit");
    const body = {
      ...((f.plan !== plan || (f.plan === "CUSTOM" && [...f.modules].sort().join() !== [...modules].sort().join())) && { plan: f.plan, ...(f.plan === "CUSTOM" && { modules: f.modules }) }),
      ...((f.plan !== plan || f.end !== start.end || f.date !== start.date) && { licenseExpiresAt: f.end === "none" ? null : f.date }),
      ...(seats !== seatLimit && { seatLimit: seats }),
    };
    if (!Object.keys(body).length) return close();
    if (await run("save", { url, method: "PUT", body })) setOpen(false);
  }

  if (!open) return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2.5">
        {extendTo && <button disabled={busy} onClick={() => run("extend", { url, method: "PUT", body: { licenseExpiresAt: extendTo } })} className={primary}>{sending === "extend" ? "Extending…" : "Extend trial by 14 days"}</button>}
        <button disabled={busy} onClick={() => { setF(start); setError(null); setOpen(true); }} className={secondary}>Change licence</button>
      </div>
      <Err>{error}</Err>
    </div>
  );
  return (
    <section aria-label={`Change licence for ${name}`} className="mt-4 border-t border-gray-200 pt-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Plan"><select value={f.plan} onChange={e => pickPlan(e.target.value)} className={field}>
          {plan === "TRIAL" && <option value="TRIAL">Trial</option>}
          {Object.entries(PLANS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
          <option value="CUSTOM">Custom</option>
        </select></Field>
        <div>
          <Field label="Licence ends"><select value={f.end} onChange={e => setF({ ...f, end: e.target.value, date: e.target.value === "date" ? f.date : "" })} className={field}>
            {!f.end && <option value="">Choose…</option>}
            <option value="date">On a date</option><option value="none">No end date</option>
          </select></Field>
          {f.end === "date" && <input type="date" aria-label="Last day" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} className={field} />}
        </div>
        <Field label={`User limit (${usersNow} in use)`}><input inputMode="numeric" placeholder="No limit" value={f.seats} onChange={e => setF({ ...f, seats: e.target.value })} className={field} /></Field>
      </div>
      {f.plan === "CUSTOM" && (
        <fieldset className="mt-4"><legend className="text-sm text-gray-600">Modules</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">{ALL_MODULES.map(m => (
            <label key={m} className="flex items-center gap-2.5 text-sm text-gray-700"><input type="checkbox" className="size-4 accent-brand" checked={f.modules.includes(m)} onChange={e => setF({ ...f, modules: e.target.checked ? [...f.modules, m] : f.modules.filter(x => x !== m) })} />{MODULE_CATALOG[m].label}</label>
          ))}</div>
        </fieldset>
      )}
      {passed && <p className="mt-3 text-sm text-amber-900">That day has passed, so {name} loses access as soon as you save. Their data is kept.</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} onClick={save} className={primary}>{busy ? "Saving…" : "Save licence"}</button><button disabled={busy} onClick={close} className={secondary}>Cancel</button></div>
    </section>
  );
}
