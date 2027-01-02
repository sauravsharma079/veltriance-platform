"use client";

import { useState } from "react";
import { CodeFields, sentCode, useAccountCode } from "@/components/AccountCode";
import { Err, Field, field, primary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { SitePick } from "@/components/SitePick";
import { type SiteChoice } from "@/lib/supplier-sites";
import { codeProblem } from "@/lib/account-codes";
import { unanswered, type Answers, type Question } from "@/lib/intake/answers";

export type AboutOptions = { categories: string[]; departments: string[]; costCentres: string[]; questions: (Question & { categories: string[] })[]; department: string };
type About = { category: string; reason: string; department: string; costCenter: string; answers: Answers };
const start = (o: AboutOptions): About => ({ category: "", reason: "", department: o.department, costCenter: "", answers: {} });
const asked = (o: AboutOptions, category: string) => (category ? o.questions.filter(q => q.categories.length === 0 || q.categories.includes(category)) : []);
/** Only answers to what's on screen: changing the category leaves the old ones behind. */
const body = (o: AboutOptions, a: About) => ({ ...a, answers: Object.fromEntries(asked(o, a.category).flatMap(q => (a.answers[q.fieldKey] === undefined || a.answers[q.fieldKey] === "" ? [] : [[q.fieldKey, a.answers[q.fieldKey]]]))) });
function missing(o: AboutOptions, a: About): string | null {
  if (!a.category) return "Choose a category";
  if (a.reason.trim().length < 3) return "Say what this is for";
  const open = unanswered(asked(o, a.category), a.answers);
  return open.length ? `Please answer: ${open.map(q => q.name).join(", ")}` : null;
}

type Account = ReturnType<typeof useAccountCode>;
const useOrderCode = (a: About, currency: string) => useAccountCode({ category: a.category, costCentre: a.costCenter, currency });

/** What the approvers are told about an order. */
function AboutFields({ options: o, value: a, onChange, account }: { options: AboutOptions; value: About; onChange: (a: About) => void; account: Account }) {
  const answer = (k: string, v: string | number | boolean) => onChange({ ...a, answers: { ...a.answers, [k]: v } });
  const pick = (list: string[], v: string) => (v && !list.includes(v) ? [v, ...list] : list);
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label="Category" wide>{o.categories.length ? <select value={a.category} onChange={e => onChange({ ...a, category: e.target.value })} className={field}><option value="" disabled>Choose a category</option>{o.categories.map(c => <option key={c}>{c}</option>)}</select> : <input value={a.category} maxLength={200} onChange={e => onChange({ ...a, category: e.target.value })} className={field} />}</Field>
      <Field label="What is it for?" wide><textarea rows={2} value={a.reason} maxLength={4000} onChange={e => onChange({ ...a, reason: e.target.value })} className={field} /></Field>
      {o.departments.length > 0 && <Field label="Department (optional)"><select value={a.department} onChange={e => onChange({ ...a, department: e.target.value })} className={field}><option value="">Not set</option>{pick(o.departments, a.department).map(c => <option key={c}>{c}</option>)}</select></Field>}
      {o.costCentres.length > 0 && account.asksCentre && <Field label="Cost centre (optional)"><select value={a.costCenter} onChange={e => onChange({ ...a, costCenter: e.target.value })} className={field}><option value="">Not set</option>{pick(o.costCentres, a.costCenter).map(c => <option key={c}>{c}</option>)}</select></Field>}
      {asked(o, a.category).map(q => {
        const v = a.answers[q.fieldKey], text = v === undefined ? "" : String(v), set = (e: { target: { value: string } }) => answer(q.fieldKey, e.target.value), label = `${q.name}${q.required ? "" : " (optional)"}`;
        return (
          <div key={q.fieldKey} className={q.fieldType === "TEXTAREA" ? "sm:col-span-2" : ""}>
            {q.fieldType === "CHECKBOX" ? <label className="flex items-start gap-2.5 text-sm text-gray-900 sm:pt-8"><input type="checkbox" checked={v === true} onChange={e => answer(q.fieldKey, e.target.checked)} className="mt-0.5 size-4 accent-brand" />{q.name}</label> : (
              <Field label={label}>
                {q.fieldType === "DROPDOWN" ? <select value={text} onChange={set} className={field}><option value="">Choose one</option>{q.options.map(x => <option key={x}>{x}</option>)}</select>
                  : q.fieldType === "TEXTAREA" ? <textarea rows={2} value={text} onChange={set} className={field} />
                  : <input type={q.fieldType === "NUMBER" ? "number" : q.fieldType === "DATE" ? "date" : "text"} step="any" value={text} onChange={e => answer(q.fieldKey, q.fieldType === "NUMBER" && e.target.value !== "" ? Number(e.target.value) : e.target.value)} className={field} />}
              </Field>
            )}
            {q.helpText && <p className="mt-1 text-sm text-gray-500">{q.helpText}</p>}
          </div>
        );
      })}
      {account.charts.length > 0 && <fieldset className="border-t border-gray-200 pt-4 sm:col-span-2"><legend className="float-left mb-3 w-full text-sm font-medium text-gray-900">Account code</legend><div className="clear-both"><CodeFields charts={account.charts} value={account.value} chosen={account.chosen} about={account.about} onChange={c => account.pick(c, costCenter => onChange({ ...a, costCenter }))} /></div></fieldset>}
    </div>
  );
}

/** For an unsent order that nobody has been asked about. */
export function AskForApproval({ poId, options, suppliers, currency, choices, deliverTo }: { choices: Record<string, SiteChoice>; deliverTo: string | null; poId: string; currency: string; options: AboutOptions; /** Only when the order has no supplier yet. */ suppliers: { id: string; name: string }[] | null }) {
  const { run, error, setError, busy } = useAction();
  const [a, setA] = useState(() => start(options)), [supplierId, setSupplier] = useState(""), [siteId, setSite] = useState(""), account = useOrderCode(a, currency), choice = choices[supplierId], many = (choice?.sites.length ?? 0) > 1;
  const send = () => {
    const no = suppliers && !supplierId ? "Choose a supplier" : missing(options, a) ?? codeProblem(account.charts, account.value);
    if (no) return setError(no);
    run("ask", ...(suppliers ? [{ url: `/api/purchase-orders/${poId}`, method: "PATCH", body: { supplierId, ...(many && siteId && { siteId }) } }] : []), { url: `/api/purchase-orders/${poId}/ask`, body: { ...body(options, a), ...sentCode(account.value) } });
  };
  return (
    <>
      <p className="mt-1 text-sm text-gray-600">This order didn&apos;t start as a request, so nobody has approved it yet. Say what it&apos;s for and the right people are asked.</p>
      {suppliers && <div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Supplier"><select value={supplierId} onChange={e => { setSupplier(e.target.value); setSite(""); }} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>{many && <SitePick choice={choice} value={siteId} onChange={setSite} deliverTo={deliverTo} />}</div>}
      <AboutFields options={options} value={a} onChange={setA} account={account} />
      <Err>{error}</Err>
      <button disabled={busy} onClick={send} className={`mt-4 ${primary}`}>{busy ? "Asking…" : "Ask for approval"}</button>
    </>
  );
}
