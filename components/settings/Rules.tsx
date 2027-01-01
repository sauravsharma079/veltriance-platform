"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { Conditions, nameIn, type Choices } from "@/components/settings/Conditions";
import { Confirm, Empty, Head, Tick, card } from "@/components/settings/parts";
import { Who, type Team } from "@/components/settings/Who";
import { TonePill } from "@/components/StatusPill";
import { Tabs } from "@/components/Tabs";
import { useAction } from "@/components/useAction";
import { StepFlow } from "@/components/StepFlow";
import { inTurn } from "@/lib/approval-branches";
import { RULE_KINDS, stepRows, type RuleKind } from "@/lib/approval-rule-schema";
import { inWords, type Condition } from "@/lib/rule-conditions";
import { RULES, STEPS, STEP_KEYS, type StepKey } from "@/lib/settings-words";

type Step = { stepType: StepKey; stepLabel: string | null; approverUserIds: string[]; approverGroupIds: string[]; approverMode: "ANY" | "ALL"; beside: boolean };
export type Rule = { id: string; kind: RuleKind; name: string; active: boolean; applies: boolean; /** Its conditions can't be read, so it's never applied. */ broken: boolean; minAmount: number | null; maxAmount: number | null; conditions: Condition[]; message: string | null; watcherUserIds: string[]; watcherGroupIds: string[]; steps: Step[] };
type Shared = Team & { choices: Choices };

const n = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: 2 });
function when(r: Rule, choices: Choices) {
  const amount = r.minAmount !== null && r.maxAmount !== null ? `from ${n(r.minAmount)} to ${n(r.maxAmount)}` : r.minAmount !== null ? `of ${n(r.minAmount)} or more` : r.maxAmount !== null ? `up to ${n(r.maxAmount)}` : "";
  if (!r.conditions.length) return amount ? `Requests ${amount}` : "Every request";
  const said = r.conditions.map(c => inWords(c, nameIn(choices))).map(s => s.replace(/^[A-Z]/, x => x.toLowerCase()));
  return `Requests${amount && ` ${amount}`} where ${said.join(", and ")}`;
}
function named(users: string[], groupIds: string[], t: Team) {
  return [...groupIds.flatMap(id => { const g = t.groups.find(x => x.id === id); return g ? [g.name] : []; }), ...users.flatMap(id => { const p = t.people.find(x => x.id === id); return p?.here ? [p.name] : []; })];
}
function who(s: Step, t: Team) {
  const names = named(s.approverUserIds, s.approverGroupIds, t);
  if (names.length === 0) return s.stepType === "CUSTOM" ? "Any Admin" : STEPS[s.stepType].label;
  const everyone = s.approverMode === "ALL" && (names.length > 1 || s.approverGroupIds.length > 0);
  return everyone ? `All of ${names.join(", ")}` : names.length === 1 ? names[0] : `Any of ${names.join(", ")}`;
}
/** The steps as they'd be asked, for drawing. */
const turns = (steps: Step[], t: Team) => inTurn(stepRows(steps) as (Step & { sequence: number })[]).map(x => x.map(s => { const by = who(s, t); return s.stepLabel ? { title: s.stepLabel, who: by } : { title: by }; }));

export function Rules({ rules, kind, base, ...shared }: { rules: Rule[]; kind: RuleKind; /** The address of this tab, to add the kind to. */ base: string } & Shared) {
  const { run, error, busy } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const words = RULES[kind], shown = rules.filter(r => r.kind === kind), ordered = kind === "APPROVAL";
  const move = (i: number, by: number) => { const order = shown.map(r => r.id); [order[i], order[i + by]] = [order[i + by], order[i]]; run("order", { url: "/api/admin/approval-rules", method: "PUT", body: { order: [...order, ...rules.filter(r => r.kind !== kind).map(r => r.id)] } }); };
  return (
    <section>
      <div className="mb-6"><Tabs label="Kinds of rules" tabs={RULE_KINDS.map(k => ({ label: RULES[k].label, href: `${base}&kind=${k.toLowerCase()}`, on: k === kind, count: rules.filter(r => r.kind === k).length }))} /></div>
      <Head title={words.label} note={words.note}><button onClick={() => setOpen("add")} className={primary}>{words.add}</button></Head>
      <Err>{error}</Err>
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">{words.add}</h3><RuleForm key={kind} kind={kind} {...shared} onClose={() => setOpen(null)} /></div>}
      {shown.length === 0 && !ordered && open !== "add" ? <Empty>{words.empty}</Empty> : (ordered || shown.length > 0) && (
        <ol className={`${card} divide-y divide-gray-100`}>
          {shown.map((r, i) => {
            const left = [...r.steps.flatMap(s => s.approverUserIds), ...r.watcherUserIds].filter(id => !shared.people.find(p => p.id === id)?.here).length;
            return (
              <li key={r.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-72">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{r.name}</span>{!r.applies || r.broken ? <TonePill label="Not used" tone="waiting" /> : !r.active && <TonePill label="Off" tone="quiet" />}</p>
                    <p className="mt-0.5 break-words text-sm text-gray-600">{when(r, shared.choices)}</p>
                    {r.message && <p className="mt-2 break-words border-l-2 border-gray-200 pl-3 text-sm text-gray-900">{r.message}</p>}
                    {kind === "WATCH" && <p className="mt-1 break-words text-sm text-gray-900">Keeps informed: {named(r.watcherUserIds, r.watcherGroupIds, shared).join(", ") || "nobody who still has access"}</p>}
                    {ordered && (r.steps.length > 0 ? <div className="mt-3"><StepFlow turns={turns(r.steps, shared)} /></div> : <p className="mt-0.5 text-sm text-gray-900">No approval steps</p>)}
                  </div>
                  <div className="flex items-center gap-4">
                    {ordered && shown.length > 1 && <><button disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${r.name} up`} className={textButton}>Up</button><button disabled={busy || i === shown.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${r.name} down`} className={textButton}>Down</button></>}
                    <button onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} aria-label={`Edit ${r.name}`} className={textButton}>{open === r.id ? "Close" : "Edit"}</button>
                  </div>
                </div>
                {!r.applies && <div className="mt-3"><Warn as="p">This was made for something other than purchase requests, and nothing else uses approval rules, so it isn&apos;t applied. To use it for purchase requests, open it and save it. Otherwise delete it.</Warn></div>}
                {r.broken && <div className="mt-3"><Warn as="p">This rule&apos;s conditions can&apos;t be read, so it isn&apos;t applied. Open it, set them again and save it.</Warn></div>}
                {ordered && r.steps.length === 0 && <div className="mt-3"><Warn as="p">This rule is skipped, because it doesn&apos;t say who approves.</Warn></div>}
                {left > 0 && <div className="mt-3"><Warn as="p">{left === 1 ? "Someone named here no longer has" : `${left} people named here no longer have`} access, so they aren&apos;t {ordered ? "asked. If nobody else is named in that step, it goes to whoever handles that kind of step" : "told"}.</Warn></div>}
                {open === r.id && <div className="mt-4 border-t border-gray-100 pt-1"><RuleForm rule={r} kind={kind} {...shared} onClose={() => setOpen(null)} />
                  <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
                    {r.applies && <button disabled={busy} onClick={() => run("toggle", { url: `/api/admin/approval-rules/${r.id}`, method: "PATCH", body: { active: !r.active } })} className={textButton}>{r.active ? "Switch off" : "Switch on"}</button>}
                    <Confirm label="Delete" question={`Delete "${r.name}"?${ordered ? " Requests already waiting keep their approvers." : ""}`} yes="Delete" call={{ url: `/api/admin/approval-rules/${r.id}`, method: "DELETE" }} />
                  </div></div>}
              </li>
            );
          })}
          {ordered && <li className="px-5 py-4 text-sm"><p className="font-medium text-gray-900">When no rule fits</p><p className="mt-0.5 text-gray-600">Under 5,000: the requester&apos;s manager. From 5,000: their manager, then Procurement. From 25,000: Procurement, then an Admin.</p></li>}
        </ol>
      )}
      <p className="mt-3 text-sm text-gray-600">Amounts are compared in whatever currency the request is in. They aren&apos;t converted.</p>
    </section>
  );
}

const blank = (): Step => ({ stepType: "MANAGER", stepLabel: null, approverUserIds: [], approverGroupIds: [], approverMode: "ANY", beside: false });
function RuleForm({ rule, kind, people, groups, choices, onClose }: { rule?: Rule; kind: RuleKind; onClose: () => void } & Shared) {
  const { run, error, setError, busy } = useAction();
  const [f, setF] = useState({ name: rule?.name ?? "", min: rule?.minAmount?.toString() ?? "", max: rule?.maxAmount?.toString() ?? "", message: rule?.message ?? "" }), [conditions, setConditions] = useState<Condition[]>(rule?.conditions ?? []);
  // People who have left are dropped on saving, so the rule says what it does.
  const here = (ids: string[]) => ids.filter(id => people.some(p => p.id === id && p.here)), still = (ids: string[]) => ids.filter(id => groups.some(g => g.id === id));
  const [steps, setSteps] = useState<Step[]>(() => rule?.steps.length ? rule.steps.map(s => ({ ...s, approverUserIds: here(s.approverUserIds), approverGroupIds: still(s.approverGroupIds) })) : [blank()]);
  const [watch, setWatch] = useState({ users: here(rule?.watcherUserIds ?? []), groups: still(rule?.watcherGroupIds ?? []) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), change = (i: number, s: Partial<Step>) => setSteps(steps.map((x, j) => (j === i ? { ...x, ...s } : x)));
  // What ran beside a removed step doesn't move up beside the one before that.
  const remove = (i: number) => setSteps(steps.filter((_, j) => j !== i).map((s, j) => (j === i && !steps[i].beside ? { ...s, beside: false } : s)));
  const amount = (s: string) => (s.trim() ? Number(s.replace(/[,\s]/g, "")) : null), words = RULES[kind], team = { people, groups };
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const minAmount = amount(f.min), maxAmount = amount(f.max);
    if (Number.isNaN(minAmount) || Number.isNaN(maxAmount)) return setError("Amounts have to be numbers");
    if (await run("save", { url: `/api/admin/approval-rules${rule ? `/${rule.id}` : ""}`, method: rule ? "PATCH" : "POST", body: { kind, name: f.name, active: rule && rule.applies ? rule.active : true, minAmount, maxAmount, conditions, message: f.message || null, watcherUserIds: watch.users, watcherGroupIds: watch.groups, steps: kind === "APPROVAL" ? steps : [] } })) onClose();
  }
  return (
    <form onSubmit={save}>
      <div className="mt-3"><Field label="Name"><input value={f.name} maxLength={120} placeholder={words.example} onChange={set("name")} className={field} /></Field></div>
      <h4 className="mt-6 text-sm font-semibold text-gray-900">When it applies</h4>
      <p className="mt-1 text-sm text-gray-600">{kind === "BLOCK" ? "Set an amount, a condition or both." : "Leave all of this empty for every request."}</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="From this amount"><input inputMode="decimal" value={f.min} placeholder="Any" onChange={set("min")} className={field} /></Field>
        <Field label="Up to this amount"><input inputMode="decimal" value={f.max} placeholder="Any" onChange={set("max")} className={field} /></Field>
      </div>
      <div className="mt-4"><Conditions value={conditions} onChange={setConditions} choices={choices} /></div>
      {(kind === "BLOCK" || kind === "WARN") && <><h4 className="mt-6 text-sm font-semibold text-gray-900">What the requester reads</h4><div className="mt-2"><Field label={kind === "BLOCK" ? "Say why it can't be submitted, and what to do instead" : "Say what to check before they submit"}><textarea rows={3} value={f.message} maxLength={400} placeholder={words.says} onChange={set("message")} className={`${field} h-auto py-2`} /></Field></div></>}
      {kind === "WATCH" && <><h4 className="mt-6 text-sm font-semibold text-gray-900">Who is kept informed</h4><p className="mt-1 text-sm text-gray-600">They can open the request and get an email when it&apos;s submitted, decided and ordered. They don&apos;t approve anything.</p><div className="mt-3"><Who {...team} label="People and groups" users={watch.users} groupIds={watch.groups} onChange={(users, groups) => setWatch({ users, groups })} /></div></>}
      {kind === "APPROVAL" && <>
        <h4 className="mt-6 text-sm font-semibold text-gray-900">Who approves, in order</h4>
        <ol className="mt-3 space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="rounded-lg border border-gray-200 p-4">
              <div className="flex items-end gap-4"><div className="flex-1"><Field label={`Step ${i + 1}`}><select value={s.stepType} onChange={e => change(i, { stepType: e.target.value as StepKey, ...(e.target.value === "MANAGER" && { approverUserIds: [], approverGroupIds: [] }) })} className={field}>{STEP_KEYS.map(k => <option key={k} value={k}>{STEPS[k].label}</option>)}</select></Field></div>{steps.length > 1 && <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => remove(i)} className={`${textButton} pb-2.5`}>Remove</button>}</div>
              {i > 0 && <div className="mt-3"><Tick checked={s.beside} onChange={v => change(i, { beside: v })}>Ask at the same time as step {i}, instead of after it</Tick></div>}
              <div className="mt-3"><Field label="What this step is called (optional)"><input value={s.stepLabel ?? ""} maxLength={80} placeholder="Legal review" onChange={e => change(i, { stepLabel: e.target.value || null })} className={field} /></Field></div>
              {STEPS[s.stepType].note && s.approverUserIds.length + s.approverGroupIds.length === 0 && <p className="mt-1.5 text-sm text-gray-500">{STEPS[s.stepType].note}</p>}
              {s.stepType !== "MANAGER" && <div className="mt-3"><Who {...team} label={s.stepType === "CUSTOM" ? "People and groups" : "Only these people or groups (optional)"} users={s.approverUserIds} groupIds={s.approverGroupIds} onChange={(users, groups) => change(i, { approverUserIds: users, approverGroupIds: groups })} /></div>}
              {s.stepType !== "MANAGER" && (s.approverUserIds.length > 1 || s.approverGroupIds.length > 0) && <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-900"><legend className="sr-only">How many have to approve</legend>{(["ANY", "ALL"] as const).map(m => <label key={m} className="flex cursor-pointer items-center gap-2"><input type="radio" checked={s.approverMode === m} onChange={() => change(i, { approverMode: m })} className="accent-brand" />{m === "ANY" ? "Any one of them is enough" : "All of them have to approve"}</label>)}</fieldset>}
            </li>
          ))}
        </ol>
        {steps.length < 10 && <button type="button" onClick={() => setSteps([...steps, { ...blank(), stepType: "FINANCE" }])} className={`${textButton} mt-3`}>Add a step</button>}
        <div className="mt-5 rounded-lg bg-brand-soft p-4"><p className="mb-3 text-sm text-gray-600">How it will run</p><StepFlow turns={turns(steps, team)} /></div>
      </>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : rule ? "Save" : "Add"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
