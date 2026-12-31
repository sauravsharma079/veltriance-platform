"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CodeFields, ItemCode, sentCode, useAccountCode, type Chosen } from "@/components/AccountCode";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";
import { useAction } from "@/components/useAction";
import { codeProblem } from "@/lib/account-codes";
import { money } from "@/lib/format";
import { unanswered, type Answers, type Question } from "@/lib/intake/answers";

export type AboutOptions = { categories: string[]; departments: string[]; costCentres: string[]; questions: (Question & { categories: string[] })[]; department: string; costCenter: string };
type About = { category: string; reason: string; department: string; costCenter: string; answers: Answers };
const start = (o: AboutOptions): About => ({ category: "", reason: "", department: o.department, costCenter: o.costCenter, answers: {} });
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
      {o.costCentres.length > 0 && <Field label="Cost centre (optional)"><select value={a.costCenter} onChange={e => { onChange({ ...a, costCenter: e.target.value }); account.followCentre(); }} className={field}><option value="">Not set</option>{pick(o.costCentres, a.costCenter).map(c => <option key={c}>{c}</option>)}</select></Field>}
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
      {account.charts.length > 0 && <fieldset className="border-t border-gray-200 pt-4 sm:col-span-2"><legend className="float-left mb-3 w-full text-sm font-medium text-gray-900">Account code</legend><div className="clear-both"><CodeFields charts={account.charts} value={account.value} chosen={account.chosen} onChange={c => account.pick(c, costCenter => onChange({ ...a, costCenter }))} /></div></fieldset>}
    </div>
  );
}

/** For an unsent order that nobody has been asked about. */
export function AskForApproval({ poId, options, suppliers, currency }: { poId: string; currency: string; options: AboutOptions; /** Only when the order has no supplier yet. */ suppliers: { id: string; name: string }[] | null }) {
  const { run, error, setError, busy } = useAction();
  const [a, setA] = useState(() => start(options)), [supplierId, setSupplier] = useState(""), account = useOrderCode(a, currency);
  const send = () => {
    const no = suppliers && !supplierId ? "Choose a supplier" : missing(options, a) ?? codeProblem(account.charts, account.value);
    if (no) return setError(no);
    run("ask", ...(suppliers ? [{ url: `/api/purchase-orders/${poId}`, method: "PATCH", body: { supplierId } }] : []), { url: `/api/purchase-orders/${poId}/ask`, body: { ...body(options, a), ...sentCode(account.value) } });
  };
  return (
    <>
      <p className="mt-1 text-sm text-gray-600">This order didn&apos;t start as a request, so nobody has approved it yet. Say what it&apos;s for and the right people are asked.</p>
      {suppliers && <div className="mt-4"><Field label="Supplier"><select value={supplierId} onChange={e => setSupplier(e.target.value)} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field></div>}
      <AboutFields options={options} value={a} onChange={setA} account={account} />
      <Err>{error}</Err>
      <button disabled={busy} onClick={send} className={`mt-4 ${primary}`}>{busy ? "Asking…" : "Ask for approval"}</button>
    </>
  );
}

type Line = { key: number; description: string; quantity: string; unitPrice: string; code: Chosen | null };
type Supplier = { id: string; name: string; email: string; terms: string; method: string; endpoint: string };
const blank = (key: number): Line => ({ key, description: "", quantity: "1", unitPrice: "", code: null });
const lineTotal = (l: Line) => Math.round((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * 100) / 100;

export function NewOrder({ options, suppliers, requests, currency, currencies, from }: { options: AboutOptions; suppliers: Supplier[]; requests: { id: string; number: string; title: string; currency: string; left: number }[]; currency: string; currencies: string[]; from: string }) {
  const router = useRouter(), { run, error, setError, busy } = useAction();
  const first = requests.find(r => r.id === from);
  const [requestId, setRequest] = useState(first?.id ?? ""), [about, setAbout] = useState(() => start(options)), [leaving, setLeaving] = useState(false);
  const [f, setF] = useState({ supplierId: "", method: "EMAIL", to: "", currency: first?.currency ?? currency, terms: "", address: "", date: "", notes: "" });
  const [lines, setLines] = useState<Line[]>([blank(0)]);
  const chosen = requests.find(r => r.id === requestId), supplier = suppliers.find(s => s.id === f.supplierId);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const account = useOrderCode(about, f.currency);
  const line = (key: number, k: keyof Line, v: Line[keyof Line]) => setLines(lines.map(l => (l.key === key ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + lineTotal(l), 0), waiting = busy || leaving;

  function chooseSupplier(id: string) {
    const s = suppliers.find(x => x.id === id);
    if (s) setF({ ...f, supplierId: id, method: s.method, to: s.method === "CXML" ? s.endpoint : s.email, terms: s.terms });
  }
  function problem(): string | null {
    if (!f.supplierId) return "Choose a supplier";
    if (f.method !== "MANUAL" && !f.to.trim()) return f.method === "CXML" ? "Add the supplier's cXML address" : "Add the supplier's email address";
    if (lines.some(l => !l.description.trim())) return "Describe each item";
    if (lines.some(l => !(Number(l.quantity) > 0))) return "Quantities must be more than zero";
    if (lines.some(l => lineTotal(l) <= 0)) return "Every item needs a price";
    if (chosen && Math.round(total * 100) > Math.round(chosen.left * 100)) return `That's more than ${chosen.number} has left, which is ${money(chosen.left, chosen.currency)}`;
    return chosen ? null : missing(options, about) ?? codeProblem(account.charts, account.value);
  }
  async function submit() {
    const no = problem();
    if (no) return setError(no);
    const made = await run("make", { url: "/api/purchase-orders", body: {
      ...(chosen ? { requisitionId: chosen.id } : { about: { ...body(options, about), ...sentCode(account.value) } }), supplierId: f.supplierId, routingMethod: f.method, currency: f.currency,
      ...(f.method !== "MANUAL" && { supplierEmail: f.to.trim() }), paymentTerms: f.terms.trim() || undefined, deliveryAddress: f.address.trim() || undefined, notes: f.notes.trim() || undefined, expectedDelivery: f.date || undefined,
      lineItems: lines.map(l => ({ description: l.description.trim(), quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), ...(!chosen && l.code && (c => c && { glCoaId: c.chartOfAccountId, glCoding: c.glCoding })(sentCode(account.work(l.code)))) })),
    } });
    if (made) { setLeaving(true); router.push(`/dashboard/purchase-orders/${(made.purchaseOrder as { id: string }).id}`); }
  }

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0 space-y-10">
        {requests.length > 0 && (
          <section>
            <Heading>What is this order for?</Heading>
            <select aria-label="What is this order for?" value={requestId} onChange={e => { const r = requests.find(x => x.id === e.target.value); setRequest(e.target.value); if (r) setF({ ...f, currency: r.currency }); }} className={field}>
              <option value="">A new purchase nobody has approved yet</option>
              {requests.map(r => <option key={r.id} value={r.id}>{r.number}, {r.title} ({money(r.left, r.currency)} left)</option>)}
            </select>
          </section>
        )}

        <section>
          <Heading>Items</Heading>
          <ul className="mt-3 space-y-4">
            {lines.map((l, i) => (
              <li key={l.key} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="col-span-2 sm:col-span-4"><Field label="What are you ordering?"><input value={l.description} maxLength={500} onChange={e => line(l.key, "description", e.target.value)} className={field} /></Field></div>
                  <Field label="Quantity"><input type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={e => line(l.key, "quantity", e.target.value)} className={field} /></Field>
                  <Field label="Price each"><input type="number" inputMode="decimal" min="0" step="any" value={l.unitPrice} onChange={e => line(l.key, "unitPrice", e.target.value)} className={field} /></Field>
                </div>
                {!chosen && lines.length > 1 && account.charts.length > 0 && <div className="mt-3"><ItemCode charts={account.charts} whole={account.value} work={account.work} chosen={l.code} onChange={c => line(l.key, "code", c)} /></div>}
                {lines.length > 1 && <div className="mt-3 flex justify-between gap-4 text-sm"><button aria-label={`Remove item ${i + 1}`} onClick={() => setLines(lines.filter(x => x.key !== l.key))} className={textButton}>Remove</button><span className="text-gray-900">{money(lineTotal(l), f.currency)}</span></div>}
              </li>
            ))}
          </ul>
          <button onClick={() => setLines([...lines, blank(Math.max(...lines.map(l => l.key)) + 1)])} className={`mt-3 ${textButton}`}>Add another item</button>
        </section>

        <section>
          <Heading>Supplier</Heading>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Who is it from?"><select value={f.supplierId} onChange={e => chooseSupplier(e.target.value)} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Currency"><select value={f.currency} disabled={!!chosen} onChange={set("currency")} className={field}>{[...new Set([f.currency, ...currencies])].map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="How to send it"><select value={f.method} onChange={e => setF({ ...f, method: e.target.value, to: e.target.value === "CXML" ? supplier?.endpoint ?? "" : e.target.value === "EMAIL" ? supplier?.email ?? "" : "" })} className={field}><option value="EMAIL">Email</option><option value="CXML">cXML, straight to their system</option><option value="MANUAL">I&apos;ll send it myself</option></select></Field>
            {f.method !== "MANUAL" && <Field label={f.method === "CXML" ? "Supplier's cXML address" : "Supplier's email"}><input type={f.method === "CXML" ? "url" : "email"} value={f.to} onChange={set("to")} className={field} /></Field>}
            <Field label="Payment terms (optional)"><input value={f.terms} maxLength={120} onChange={set("terms")} className={field} /></Field>
            <Field label="Needed by (optional)"><input type="date" value={f.date} onChange={set("date")} className={field} /></Field>
            <Field label="Deliver to (optional)" wide><input value={f.address} maxLength={500} onChange={set("address")} className={field} /></Field>
            <Field label="Note to the supplier (optional)" wide><textarea rows={2} value={f.notes} maxLength={1000} onChange={set("notes")} className={field} /></Field>
          </div>
          {suppliers.length === 0 && <p className="mt-3 text-sm text-gray-600">No suppliers are approved yet. An order can only go to one who is.</p>}
        </section>

        {!chosen && <section><Heading>For the approvers</Heading><AboutFields options={options} value={about} onChange={setAbout} account={account} /></section>}

        <div>
          <Err>{error}</Err>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button disabled={waiting} onClick={submit} className={primary}>{waiting ? "Saving…" : chosen ? "Create order" : "Submit for approval"}</button>
            <button disabled={waiting} onClick={() => router.push("/dashboard/purchase-orders")} className={secondary}>Cancel</button>
          </div>
        </div>
      </div>

      <aside className="space-y-3 lg:sticky lg:top-24 lg:self-start">
        <Heading>Total</Heading>
        <p className="text-2xl font-semibold text-gray-900">{money(total, f.currency)}</p>
        <p className="text-sm text-gray-600">{chosen ? `${chosen.number} is already approved, so you can send this as soon as it's created.` : f.method === "MANUAL" ? "It's approved like any other purchase, within your policies and budgets. You can send it once that's done." : "It's approved like any other purchase, within your policies and budgets, then goes to the supplier by itself."}</p>
      </aside>
    </div>
  );
}
