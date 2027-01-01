"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { Confirm, Head, Several, Tick, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { StepFlow } from "@/components/StepFlow";
import { inTurn } from "@/lib/approval-branches";
import { stepRows } from "@/lib/approval-rule-schema";
import { STEPS, STEP_KEYS, type StepKey } from "@/lib/settings-words";

type Step = { stepType: StepKey; stepLabel: string | null; approverUserIds: string[]; approverMode: "ANY" | "ALL"; beside: boolean };
export type Rule = { id: string; name: string; active: boolean; applies: boolean; minAmount: number | null; maxAmount: number | null; category: string | null; department: string | null; steps: Step[] };
type Who = { id: string; name: string; here: boolean };
type Shared = { people: Who[]; categories: string[]; departments: string[] };

const n = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: 2 });
function when(r: Pick<Rule, "minAmount" | "maxAmount" | "category" | "department">) {
  const amount = r.minAmount !== null && r.maxAmount !== null ? `from ${n(r.minAmount)} to ${n(r.maxAmount)}` : r.minAmount !== null ? `of ${n(r.minAmount)} or more` : r.maxAmount !== null ? `up to ${n(r.maxAmount)}` : "";
  return `${r.category ? `${r.category} requests` : amount || r.department ? "Requests" : "Every request"}${amount && ` ${amount}`}${r.department ? ` from ${r.department}` : ""}`;
}
function who(s: Step, people: Who[]) {
  const names = s.approverUserIds.flatMap(id => { const p = people.find(x => x.id === id); return p?.here ? [p.name] : []; });
  if (names.length === 0) return s.stepType === "CUSTOM" ? "Any Admin" : STEPS[s.stepType].label;
  return names.length === 1 ? names[0] : `${s.approverMode === "ALL" ? "All of" : "Any of"} ${names.join(", ")}`;
}
/** The steps as they'd be asked, for drawing. */
const turns = (steps: Step[], people: Who[]) => inTurn(stepRows(steps) as (Step & { sequence: number })[]).map(t => t.map(s => { const by = who(s, people); return s.stepLabel ? { title: s.stepLabel, who: by } : { title: by }; }));

export function Rules({ rules, ...shared }: { rules: Rule[] } & Shared) {
  const { run, error, busy } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const move = (i: number, by: number) => { const order = rules.map(r => r.id); [order[i], order[i + by]] = [order[i + by], order[i]]; run("order", { url: "/api/admin/approval-rules", method: "PUT", body: { order } }); };
  return (
    <section>
      <Head title="Approval rules" note="Who approves a purchase request. Rules are checked from the top, and the first one that fits is used. Policies and budgets can add approvals on top.">
        <button onClick={() => setOpen("add")} className={primary}>Add a rule</button>
      </Head>
      <Err>{error}</Err>
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a rule</h3><RuleForm {...shared} onClose={() => setOpen(null)} /></div>}
      <ol className={`${card} divide-y divide-gray-100`}>
        {rules.map((r, i) => {
          const left = r.steps.flatMap(s => s.approverUserIds).filter(id => !shared.people.find(p => p.id === id)?.here).length;
          return (
            <li key={r.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{r.name}</span>{!r.applies ? <TonePill label="Not used" tone="waiting" /> : !r.active && <TonePill label="Off" tone="quiet" />}</p>
                  <p className="mt-0.5 break-words text-sm text-gray-600">{when(r)}</p>
                  {r.steps.length > 0 ? <div className="mt-3"><StepFlow turns={turns(r.steps, shared.people)} /></div> : <p className="mt-0.5 text-sm text-gray-900">No approval steps</p>}
                </div>
                <div className="flex items-center gap-4">
                  {rules.length > 1 && <><button disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${r.name} up`} className={textButton}>Up</button><button disabled={busy || i === rules.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${r.name} down`} className={textButton}>Down</button></>}
                  <button onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} aria-label={`Change ${r.name}`} className={textButton}>{open === r.id ? "Close" : "Change"}</button>
                </div>
              </div>
              {!r.applies && <div className="mt-3"><Warn as="p">This was made for something other than purchase requests, and nothing else uses approval rules, so it isn&apos;t applied. To use it for purchase requests, open it and save it. Otherwise delete it.</Warn></div>}
              {r.steps.length === 0 && <div className="mt-3"><Warn as="p">This rule is skipped, because it doesn&apos;t say who approves.</Warn></div>}
              {left > 0 && <div className="mt-3"><Warn as="p">{left === 1 ? "Someone named here no longer has" : `${left} people named here no longer have`} access, so they aren&apos;t asked. If nobody else is named in that step, it goes to whoever handles that kind of step.</Warn></div>}
              {open === r.id && <div className="mt-4 border-t border-gray-100 pt-1"><RuleForm rule={r} {...shared} onClose={() => setOpen(null)} />
                <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
                  {r.applies && <button disabled={busy} onClick={() => run("toggle", { url: `/api/admin/approval-rules/${r.id}`, method: "PATCH", body: { active: !r.active } })} className={textButton}>{r.active ? "Switch off" : "Switch on"}</button>}
                  <Confirm label="Delete" question={`Delete "${r.name}"? Requests already waiting keep their approvers.`} yes="Delete" call={{ url: `/api/admin/approval-rules/${r.id}`, method: "DELETE" }} />
                </div></div>}
            </li>
          );
        })}
        <li className="px-5 py-4 text-sm"><p className="font-medium text-gray-900">When no rule fits</p><p className="mt-0.5 text-gray-600">Under 5,000: the requester&apos;s manager. From 5,000: their manager, then Procurement. From 25,000: Procurement, then an Admin.</p></li>
      </ol>
      <p className="mt-3 text-sm text-gray-600">Amounts are compared in whatever currency the request is in. They aren&apos;t converted.</p>
    </section>
  );
}

const blank = (): Step => ({ stepType: "MANAGER", stepLabel: null, approverUserIds: [], approverMode: "ANY", beside: false });
function RuleForm({ rule, people, categories, departments, onClose }: { rule?: Rule; onClose: () => void } & Shared) {
  const { run, error, setError, busy } = useAction();
  const [f, setF] = useState({ name: rule?.name ?? "", min: rule?.minAmount?.toString() ?? "", max: rule?.maxAmount?.toString() ?? "", category: rule?.category ?? "", department: rule?.department ?? "" });
  // People who have left are dropped on saving, so the rule says what it does.
  const [steps, setSteps] = useState<Step[]>(() => rule?.steps.length ? rule.steps.map(s => ({ ...s, approverUserIds: s.approverUserIds.filter(id => people.some(p => p.id === id && p.here)) })) : [blank()]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), change = (i: number, s: Partial<Step>) => setSteps(steps.map((x, j) => (j === i ? { ...x, ...s } : x)));
  // What ran beside a removed step doesn't move up beside the one before that.
  const remove = (i: number) => setSteps(steps.filter((_, j) => j !== i).map((s, j) => (j === i && !steps[i].beside ? { ...s, beside: false } : s)));
  const amount = (s: string) => (s.trim() ? Number(s.replace(/[,\s]/g, "")) : null), pick = (all: string[], now: string) => [...new Set([...(now ? [now] : []), ...all])], here = people.filter(p => p.here);
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const minAmount = amount(f.min), maxAmount = amount(f.max);
    if (Number.isNaN(minAmount) || Number.isNaN(maxAmount)) return setError("Amounts have to be numbers");
    if (await run("save", { url: `/api/admin/approval-rules${rule ? `/${rule.id}` : ""}`, method: rule ? "PATCH" : "POST", body: { name: f.name, active: rule && rule.applies ? rule.active : true, minAmount, maxAmount, category: f.category, department: f.department, steps } })) onClose();
  }
  return (
    <form onSubmit={save}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name" wide><input value={f.name} maxLength={120} placeholder="Large IT purchases" onChange={set("name")} className={field} /></Field>
        <Field label="From this amount"><input inputMode="decimal" value={f.min} placeholder="Any" onChange={set("min")} className={field} /></Field>
        <Field label="Up to this amount"><input inputMode="decimal" value={f.max} placeholder="Any" onChange={set("max")} className={field} /></Field>
        <Field label="Category"><select value={f.category} onChange={set("category")} className={field}><option value="">Any</option>{pick(categories, f.category).map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Department"><select value={f.department} onChange={set("department")} className={field}><option value="">Any</option>{pick(departments, f.department).map(c => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <h4 className="mt-6 text-sm font-semibold text-gray-900">Who approves, in order</h4>
      <ol className="mt-3 space-y-3">
        {steps.map((s, i) => (
          <li key={i} className="rounded-lg border border-gray-200 p-4">
            <div className="flex items-end gap-4"><div className="flex-1"><Field label={`Step ${i + 1}`}><select value={s.stepType} onChange={e => change(i, { stepType: e.target.value as StepKey })} className={field}>{STEP_KEYS.map(k => <option key={k} value={k}>{STEPS[k].label}</option>)}</select></Field></div>{steps.length > 1 && <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => remove(i)} className={`${textButton} pb-2.5`}>Remove</button>}</div>
            {i > 0 && <div className="mt-3"><Tick checked={s.beside} onChange={v => change(i, { beside: v })}>Ask at the same time as step {i}, instead of after it</Tick></div>}
            <div className="mt-3"><Field label="What this step is called (optional)"><input value={s.stepLabel ?? ""} maxLength={80} placeholder="Legal review" onChange={e => change(i, { stepLabel: e.target.value || null })} className={field} /></Field></div>
            {STEPS[s.stepType].note && s.approverUserIds.length === 0 && <p className="mt-1.5 text-sm text-gray-500">{STEPS[s.stepType].note}</p>}
            {s.stepType !== "MANAGER" && <div className="mt-3"><Several label={s.stepType === "CUSTOM" ? "People" : "Only these people (optional)"} add="Add a person" all={here} chosen={s.approverUserIds} onChange={v => change(i, { approverUserIds: v })} /></div>}
            {s.stepType !== "MANAGER" && s.approverUserIds.length > 1 && <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-900"><legend className="sr-only">How many have to approve</legend>{(["ANY", "ALL"] as const).map(m => <label key={m} className="flex cursor-pointer items-center gap-2"><input type="radio" checked={s.approverMode === m} onChange={() => change(i, { approverMode: m })} className="accent-brand" />{m === "ANY" ? "Any one of them is enough" : "All of them have to approve"}</label>)}</fieldset>}
          </li>
        ))}
      </ol>
      {steps.length < 10 && <button type="button" onClick={() => setSteps([...steps, { ...blank(), stepType: "FINANCE" }])} className={`${textButton} mt-3`}>Add a step</button>}
      <div className="mt-5 rounded-lg bg-brand-soft p-4"><p className="mb-3 text-sm text-gray-600">How it will run</p><StepFlow turns={turns(steps, people)} /></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : rule ? "Save" : "Add rule"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
