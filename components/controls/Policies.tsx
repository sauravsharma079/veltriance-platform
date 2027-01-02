"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { Confirm, Several, Tick, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { DEFAULT_CONTRACT } from "@/lib/default-route";
import { money } from "@/lib/format";
import { POLICIES, POLICY_TYPES, policySentence, type PolicyParams, type PolicyType } from "@/lib/policy-words";

export type Policy = { id: string; type: PolicyType; name: string; params: PolicyParams; active: boolean };
type Shared = { categories: string[]; currency: string; contracts: boolean };
type Props = Shared & { /** From how much services need a contract when there is no contract policy. */ services: number; policies: Policy[]; canEdit: boolean; sourcing: boolean; preferred: number };

/** Reasons a policy that is switched on still wouldn't do anything. */
function idle(p: Policy, o: Props): string | null {
  if (p.type === "REQUIRE_SOURCING" && !o.sourcing) return "Your plan doesn't include Sourcing, so this isn't applied.";
  if (p.type === "REQUIRE_CONTRACT" && !o.contracts) return "Your plan doesn't include Contracts, so this isn't applied.";
  if (p.type === "AUTO_APPROVE" && p.params.requirePreferredSupplier !== false && o.preferred === 0) return "None of your approved suppliers is marked as preferred, so nothing can be approved by this yet.";
  const lost = (p.params.categories ?? []).filter(c => !o.categories.some(x => x.toLowerCase() === c.toLowerCase()));
  return lost.length ? `${lost.join(", ")} ${lost.length === 1 ? "isn't" : "aren't"} in your list of categories, so requests are unlikely to match.` : null;
}

export function Policies(props: Props) {
  const { policies, canEdit } = props;
  // What a kind of policy can't do without, when the plan doesn't have it.
  const missing = (type: PolicyType) => type === "REQUIRE_SOURCING" && !props.sourcing ? "Sourcing" : type === "REQUIRE_CONTRACT" && !props.contracts ? "Contracts" : null;
  const [open, setOpen] = useState<string | null>(null);
  const { run, error, busy } = useAction();
  const from = money(props.services, props.currency);
  return (
    <div className="space-y-6">
      {POLICY_TYPES.map(type => {
        const mine = policies.filter(p => p.type === type);
        return (
          <section key={type} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-5">
              <div className="min-w-0 flex-1 basis-72"><h2 className="text-base font-semibold text-gray-900">{POLICIES[type].title}</h2><p className="mt-1 max-w-[62ch] text-sm text-gray-600">{POLICIES[type].about}</p></div>
              {canEdit && !missing(type) && <button onClick={() => setOpen(type)} aria-label={`Add: ${POLICIES[type].title}`} className={secondary}>Add</button>}
            </div>
            {missing(type) && mine.length === 0 && <p className="border-t border-gray-100 px-5 py-4 text-sm text-gray-600">Your plan doesn&apos;t include {missing(type)}, which this needs.</p>}
            {open === type && <div className="border-t border-gray-100 px-5 pb-5 pt-1"><PolicyForm type={type} {...props} onClose={() => setOpen(null)} /></div>}
            {type === "REQUIRE_CONTRACT" && mine.length === 0 && !missing(type) && open !== type && (
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-t border-gray-100 px-5 py-4">
                <div className="min-w-0 flex-1 basis-72 text-sm"><p className="font-medium text-gray-900">Services of {from} or more need a signed contract before they&apos;re ordered.</p><p className="mt-0.5 text-gray-600">This is how every workspace starts. Goods on the same request don&apos;t wait for it. Adding a policy of your own replaces it.</p><Err>{error}</Err></div>
                {canEdit && <button disabled={busy} onClick={() => run("off", { url: "/api/policies", body: { type, name: DEFAULT_CONTRACT, active: false, params: { currency: props.currency, minAmount: props.services, categories: [] } } })} className={textButton}>Switch off</button>}
              </div>
            )}
            {mine.length > 0 && (
              <ul className="divide-y divide-gray-100 border-t border-gray-100">
                {mine.map(p => {
                  const why = p.active ? idle(p, props) : null;
                  return (
                    <li key={p.id} className="px-5 py-4">
                      <div className="flex items-start gap-4">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{policySentence(p.type, p.params)}</span>{!p.active && <TonePill label="Off" tone="quiet" />}</p>
                          {p.name !== POLICIES[type].title && <p className="mt-0.5 break-words text-sm text-gray-500">{p.name}</p>}
                        </div>
                        {canEdit && <button onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id} aria-label={`Change: ${p.name}`} className={textButton}>{open === p.id ? "Close" : "Change"}</button>}
                      </div>
                      {why && <div className="mt-2"><Warn as="p">{why}</Warn></div>}
                      {!p.active && p.name === DEFAULT_CONTRACT && <p className="mt-1 text-sm text-gray-600">While this is off, no request needs a contract. Switched on, it covers goods too. Delete it to go back to services only.</p>}
                      {open === p.id && <div className="mt-4 border-t border-gray-100 pt-1"><PolicyForm type={type} policy={p} {...props} onClose={() => setOpen(null)} />
                        <Err>{error}</Err>
                        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
                          <button disabled={busy} onClick={() => run("toggle", { url: `/api/policies/${p.id}`, method: "PATCH", body: { active: !p.active } })} className={textButton}>{p.active ? "Switch off" : "Switch on"}</button>
                          <Confirm label="Delete" question="Delete this policy? Requests already submitted aren't affected." yes="Delete" call={{ url: `/api/policies/${p.id}`, method: "DELETE" }} />
                        </div></div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function PolicyForm({ type, policy, categories, currency, contracts, onClose }: Shared & { type: PolicyType; policy?: Policy; onClose: () => void }) {
  const { run, error, setError, busy } = useAction(), p = policy?.params ?? {};
  const [name, setName] = useState(policy && policy.name !== POLICIES[type].title ? policy.name : "");
  const [sum, setSum] = useState(String(p.maxAmount ?? p.minAmount ?? p.thresholdAmount ?? "")), [money, setMoney] = useState(p.currency ?? currency), [days, setDays] = useState(String(p.windowDays ?? 30));
  const [cats, setCats] = useState(p.categories ?? []), [preferred, setPreferred] = useState(p.requirePreferredSupplier !== false), [exempt, setExempt] = useState(p.exemptIfContracted !== false), [step, setStep] = useState(p.stepType ?? "PROCUREMENT");
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const n = Number(sum.replace(/[,\s]/g, "")), at = { currency: money };
    if (type !== "CATEGORY_STEP" && !(n > 0)) return setError("Enter an amount above zero");
    const params = type === "AUTO_APPROVE" ? { ...at, maxAmount: n, categories: cats, requirePreferredSupplier: preferred } : type === "REQUIRE_SOURCING" ? { ...at, minAmount: n, categories: cats, exemptIfContracted: exempt } : type === "REQUIRE_CONTRACT" ? { ...at, minAmount: n, categories: cats } : type === "SPLIT_ORDER" ? { ...at, thresholdAmount: n, windowDays: Number(days) } : { categories: cats, stepType: step };
    if (await run("save", { url: `/api/policies${policy ? `/${policy.id}` : ""}`, method: policy ? "PATCH" : "POST", body: { ...(!policy && { type }), name, params } })) onClose();
  }
  // A category that has since left the list stays visible, so it can be taken off.
  const all = [...new Set([...categories, ...cats])].map(c => ({ id: c, name: c }));
  return (
    <form onSubmit={save}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {type !== "CATEGORY_STEP" && <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3"><Field label={type === "AUTO_APPROVE" ? "Up to" : type === "REQUIRE_SOURCING" || type === "REQUIRE_CONTRACT" ? "From" : "Together reaching"}><input autoFocus inputMode="decimal" value={sum} onChange={e => setSum(e.target.value)} className={field} /></Field><Field label="Currency"><input value={money} maxLength={3} onChange={e => setMoney(e.target.value.toUpperCase())} className={field} /></Field></div>}
        {type === "SPLIT_ORDER" && <Field label="Within how many days"><input inputMode="numeric" value={days} onChange={e => setDays(e.target.value)} className={field} /></Field>}
        {type === "CATEGORY_STEP" && <Field label="Who else approves"><select value={step} onChange={e => setStep(e.target.value as typeof step)} className={field}><option value="PROCUREMENT">Procurement</option><option value="FINANCE">An Admin, as Finance</option>{p.stepType === "DIRECTOR" && <option value="DIRECTOR">Procurement, as Director</option>}</select></Field>}
        {type !== "SPLIT_ORDER" && <Several label={type === "CATEGORY_STEP" ? "Categories" : "Only these categories (optional)"} add="Add a category" all={all} chosen={cats} onChange={setCats} />}
      </div>
      {type === "AUTO_APPROVE" && <div className="mt-4"><Tick checked={preferred} onChange={setPreferred}>Only from preferred suppliers</Tick>{!preferred && <p className="ml-6 mt-1 text-sm text-gray-600">Any approved supplier will do, unless they&apos;re rated high risk.</p>}</div>}
      {type === "REQUIRE_SOURCING" && contracts && <div className="mt-4"><Tick checked={exempt} onChange={setExempt}>Skip quotes when every supplier has an active contract</Tick></div>}
      <div className="mt-4 sm:w-1/2 sm:pr-2"><Field label="Name (optional)"><input value={name} maxLength={120} placeholder="Shown to approvers as the reason" onChange={e => setName(e.target.value)} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : policy ? "Save" : "Add policy"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
