"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Confirm, Empty, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { money } from "@/lib/format";

export type BudgetRow = {
  id: string; name: string; amount: number; currency: string; department: string | null; costCenter: string | null; category: string | null; warnPct: number; hardStop: boolean; active: boolean;
  first: string; last: string; dates: string; when: "now" | "later" | "ended"; requested: number; ordered: number; committed: number; remaining: number; pct: number;
};
type Lists = { categories: string[]; departments: string[]; costCentres: string[] };
type Shared = Lists & { currency: string };

const GROUPS = [{ key: "now", title: "Running now" }, { key: "later", title: "Not started yet" }, { key: "off", title: "Switched off" }, { key: "ended", title: "Ended" }] as const;

export function Budgets({ rows, canEdit, ...shared }: Shared & { rows: BudgetRow[]; canEdit: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {canEdit && open !== "add" && <button onClick={() => setOpen("add")} className={`mt-5 ${primary}`}>Add a budget</button>}
      {open === "add" && <div className={`${card} mt-5 p-5`}><h2 className="text-base font-semibold text-gray-900">Add a budget</h2><BudgetForm {...shared} onClose={() => setOpen(null)} /></div>}
      {rows.length === 0 && open !== "add" && <div className="mt-8"><Empty>No budgets yet, so requests aren&apos;t checked against one.</Empty></div>}
      {GROUPS.map(g => {
        const mine = rows.filter(b => (g.key === "off" ? !b.active && b.when !== "ended" : b.when === g.key && (b.active || g.key === "ended")));
        return mine.length > 0 && (
          <section key={g.key} className="mt-8">
            <h2 className="text-base font-semibold text-gray-900">{g.title}</h2>
            <ul className={`${card} mt-3 divide-y divide-gray-100`}>{mine.map(b => <li key={b.id} className="px-5 py-5"><Row b={b} canEdit={canEdit} open={open === b.id} toggle={() => setOpen(open === b.id ? null : b.id)} {...shared} /></li>)}</ul>
          </section>
        );
      })}
    </>
  );
}

function Row({ b, canEdit, open, toggle, ...shared }: Shared & { b: BudgetRow; canEdit: boolean; open: boolean; toggle: () => void }) {
  const { run, error, busy } = useAction();
  const over = b.remaining < 0, near = !over && b.pct >= b.warnPct;
  const scope = [b.department, b.costCenter, b.category].filter(Boolean).join(", ") || "All purchases";
  return (
    <>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{b.name}</span>{over ? <TonePill label="Over budget" tone="bad" /> : near && <TonePill label={b.remaining === 0 ? "Fully used" : "Nearly used"} tone="waiting" />}</p>
          <p className="mt-0.5 break-words text-sm text-gray-600">{scope}. {b.dates}.</p>
        </div>
        {canEdit && <button onClick={toggle} aria-expanded={open} aria-label={`Change ${b.name}`} className={textButton}>{open ? "Close" : "Change"}</button>}
      </div>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="text-sm text-gray-600"><span className="text-lg font-semibold text-gray-900">{money(b.committed, b.currency)}</span> of {money(b.amount, b.currency)}</p>
        <p className={`text-sm font-medium ${over ? "text-red-700" : "text-gray-900"}`}>{over ? `${money(-b.remaining, b.currency)} over` : `${money(b.remaining, b.currency)} left`}</p>
      </div>
      <div role="img" aria-label={`${Math.round(b.pct)}% used`} className="relative mt-2 h-2.5 rounded-full bg-gray-100">
        <div className="flex h-full overflow-hidden rounded-full"><span className={over ? "bg-red-600" : "bg-brand"} style={{ width: `${b.committed > 0 ? (b.ordered / Math.max(b.amount, b.committed)) * 100 : 0}%` }} /><span className={over ? "bg-red-300" : "bg-ordered-pale"} style={{ width: `${b.committed > 0 ? (b.requested / Math.max(b.amount, b.committed)) * 100 : 0}%` }} /></div>
        {!over && b.warnPct < 100 && <span aria-hidden="true" className="absolute -inset-y-1 w-0.5 bg-gray-700" style={{ left: `${b.warnPct}%` }} />}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">
        <span className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2 rounded-full ${over ? "bg-red-600" : "bg-brand"}`} />{money(b.ordered, b.currency)} ordered</span>
        <span className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2 rounded-full ${over ? "bg-red-300" : "bg-ordered-pale"}`} />{money(b.requested, b.currency)} requested</span>
        <span>Warns at {b.warnPct}%</span><span>{b.hardStop ? "Requests that would go over are refused" : "Requests that would go over need an Admin"}</span>
      </p>
      {open && <div className="mt-4 border-t border-gray-100 pt-1"><BudgetForm budget={b} {...shared} onClose={toggle} /><Err>{error}</Err>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
          <button disabled={busy} onClick={() => run("toggle", { url: `/api/budgets/${b.id}`, method: "PATCH", body: { active: !b.active } })} className={textButton}>{b.active ? "Switch off" : "Switch on"}</button>
          <Confirm label="Delete" question={`Delete "${b.name}"? Requests are no longer checked against it. Requests and orders themselves stay.`} yes="Delete" call={{ url: `/api/budgets/${b.id}`, method: "DELETE" }} />
        </div></div>}
    </>
  );
}

function BudgetForm({ budget: b, currency, categories, departments, costCentres, onClose }: Shared & { budget?: BudgetRow; onClose: () => void }) {
  const { run, error, setError, busy } = useAction();
  const [f, setF] = useState({ name: b?.name ?? "", amount: b ? String(b.amount) : "", currency: b?.currency ?? currency, startDate: b?.first ?? "", endDate: b?.last ?? "", department: b?.department ?? "", costCenter: b?.costCenter ?? "", category: b?.category ?? "", warnPct: String(b?.warnPct ?? 80) }), [hardStop, setHard] = useState(b?.hardStop ?? false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const amount = Number(f.amount.replace(/[,\s]/g, "")), warnPct = Number(f.warnPct.replace("%", ""));
    if (!(amount > 0)) return setError("Enter an amount above zero");
    if (await run("save", { url: `/api/budgets${b ? `/${b.id}` : ""}`, method: b ? "PATCH" : "POST", body: { ...f, amount, warnPct, hardStop } })) onClose();
  }
  const pick = (label: string, k: "department" | "costCenter" | "category", all: string[]) => <Field label={label}><select value={f[k]} onChange={set(k)} className={field}><option value="">Any</option>{[...new Set([...(f[k] ? [f[k]] : []), ...all])].map(x => <option key={x}>{x}</option>)}</select></Field>;
  return (
    <form onSubmit={save} noValidate>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input autoFocus={!b} value={f.name} maxLength={120} onChange={set("name")} className={field} /></Field>
        <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3"><Field label="Amount, including tax"><input inputMode="decimal" value={f.amount} onChange={set("amount")} className={field} /></Field><Field label="Currency"><input value={f.currency} maxLength={3} onChange={e => setF({ ...f, currency: e.target.value.toUpperCase() })} className={field} /></Field></div>
        <Field label="First day"><input type="date" value={f.startDate} onChange={set("startDate")} className={field} /></Field>
        <Field label="Last day"><input type="date" min={f.startDate || undefined} value={f.endDate} onChange={set("endDate")} className={field} /></Field>
      </div>
      <h3 className="mt-6 text-sm font-semibold text-gray-900">What it covers</h3>
      <p className="mt-1 text-sm text-gray-600">Leave these as Any to cover everything. If you choose more than one, a request has to match them all.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-3">{pick("Department", "department", departments)}{pick("Cost centre", "costCenter", costCentres)}{pick("Category", "category", categories)}</div>
      <fieldset className="mt-6"><legend className="text-sm font-semibold text-gray-900">When a request would go over</legend>
        <div className="mt-2 space-y-2 text-sm text-gray-900">{([[false, "An Admin has to approve it"], [true, "Refuse it, so it can't be submitted"]] as const).map(([v, label]) => <label key={label} className="flex cursor-pointer items-center gap-2"><input type="radio" name={`over-${b?.id ?? "new"}`} checked={hardStop === v} onChange={() => setHard(v)} className="accent-brand" />{label}</label>)}</div>
      </fieldset>
      <div className="mt-4 max-w-64"><Field label="Warn approvers from (% used)"><input inputMode="numeric" value={f.warnPct} onChange={set("warnPct")} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : b ? "Save" : "Add budget"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
