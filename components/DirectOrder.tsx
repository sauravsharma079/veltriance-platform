"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CodeFields, ItemCode, sentCode, useAccountCode, type Chosen } from "@/components/AccountCode";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";
import { blankLine, lineAmount, LineFields, lineProblem, sentLine, type LineText } from "@/components/LineFields";
import { useAction } from "@/components/useAction";
import { SitePick } from "@/components/SitePick";
import { orderDetails, suggestSite, type Contactable, type SiteChoice } from "@/lib/supplier-sites";
import { codeProblem } from "@/lib/account-codes";
import { money } from "@/lib/format";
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

type Line = LineText & { key: number; code: Chosen | null; part: string };
type Supplier = Contactable & { id: string; name: string };
const blank = (key: number, service = false): Line => ({ ...blankLine(service), key, code: null, part: "" });

export function NewOrder({ options, suppliers, choices, requests, currency, currencies, from }: { options: AboutOptions; suppliers: Supplier[]; choices: Record<string, SiteChoice>; requests: { id: string; number: string; title: string; currency: string; left: number }[]; currency: string; currencies: string[]; from: string }) {
  const router = useRouter(), { run, error, setError, busy } = useAction();
  const first = requests.find(r => r.id === from);
  const [requestId, setRequest] = useState(first?.id ?? ""), [about, setAbout] = useState(() => start(options)), [leaving, setLeaving] = useState(false);
  const [f, setF] = useState({ supplierId: "", siteId: "", address: "", date: "", notes: "" });
  // Empty until someone types over them: until then they follow the supplier and the site.
  const [own, setOwn] = useState<{ method?: string; to?: string; terms?: string; currency?: string }>({});
  const [lines, setLines] = useState<Line[]>([blank(0)]);
  const chosen = requests.find(r => r.id === requestId), supplier = suppliers.find(s => s.id === f.supplierId), choice = choices[f.supplierId];
  const site = choice && (choice.sites.find(s => s.id === f.siteId) ?? suggestSite(choice.sites, { deliverTo: f.address, past: choice.past })?.site), usual = supplier && orderDetails(supplier, site as Contactable | undefined);
  const method = own.method ?? usual?.routingMethod ?? "EMAIL", to = own.to ?? (method === "CXML" ? usual?.cxmlEndpoint : usual?.supplierEmail) ?? "", terms = own.terms ?? usual?.paymentTerms ?? "", cur = chosen?.currency ?? own.currency ?? site?.currency ?? currency;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const account = useOrderCode(about, cur);
  const line = (key: number, x: Partial<Line>) => setLines(lines.map(l => (l.key === key ? { ...l, ...x } : l)));
  const add = (service: boolean) => setLines([...lines, blank(Math.max(...lines.map(l => l.key)) + 1, service)]), services = lines.every(l => l.service);
  const total = lines.reduce((s, l) => s + lineAmount(l), 0), waiting = busy || leaving;

  const choose = (x: { supplierId?: string; siteId: string }) => { setF({ ...f, ...x }); setOwn({ currency: own.currency }); };
  function problem(): string | null {
    if (!f.supplierId) return "Choose a supplier";
    if (method !== "MANUAL" && !to.trim()) return method === "CXML" ? "Add the supplier's cXML address" : "Add the supplier's email address";
    const wrong = lines.map(lineProblem).find(Boolean);
    if (wrong) return wrong;
    if (lines.some(l => lineAmount(l) <= 0)) return "Every item needs a price";
    if (chosen && Math.round(total * 100) > Math.round(chosen.left * 100)) return `That's more than ${chosen.number} has left, which is ${money(chosen.left, chosen.currency)}`;
    return chosen ? null : missing(options, about) ?? codeProblem(account.charts, account.value);
  }
  async function submit() {
    const no = problem();
    if (no) return setError(no);
    const made = await run("make", { url: "/api/purchase-orders", body: {
      ...(chosen ? { requisitionId: chosen.id } : { about: { ...body(options, about), ...sentCode(account.value) } }), supplierId: f.supplierId, ...(site && { siteId: site.id }), routingMethod: method, currency: cur,
      ...(method !== "MANUAL" && { supplierEmail: to.trim() }), paymentTerms: terms.trim() || undefined, deliveryAddress: f.address.trim() || undefined, notes: f.notes.trim() || undefined, expectedDelivery: f.date || undefined,
      lineItems: lines.map(l => ({ ...sentLine(l), ...(!l.service && l.part.trim() && { partNumber: l.part.trim() }), ...(!chosen && l.code && (c => c && { glCoaId: c.chartOfAccountId, glCoding: c.glCoding })(sentCode(account.work(l.code)))) })),
    } });
    if (made) { setLeaving(true); router.push(`/dashboard/purchase-orders/${(made.purchaseOrder as { id: string }).id}`); }
  }

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0 space-y-10">
        {requests.length > 0 && (
          <section>
            <Heading>What is this order for?</Heading>
            <select aria-label="What is this order for?" value={requestId} onChange={e => setRequest(e.target.value)} className={field}>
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
                <LineFields value={l} onChange={x => line(l.key, x)} priced />
                {!l.service && <div className="mt-4 grid grid-cols-2 gap-4"><div className="col-span-2 sm:col-span-1"><Field label="Supplier's part number (optional)"><input value={l.part} maxLength={100} onChange={e => line(l.key, { part: e.target.value })} className={field} /></Field></div></div>}
                {!chosen && lines.length > 1 && account.charts.length > 0 && <div className="mt-3"><ItemCode about={account.about} charts={account.charts} whole={account.value} work={account.work} chosen={l.code} onChange={code => line(l.key, { code })} /></div>}
                {lines.length > 1 && <div className="mt-3 flex justify-between gap-4 text-sm"><button aria-label={`Remove item ${i + 1}`} onClick={() => setLines(lines.filter(x => x.key !== l.key))} className={textButton}>Remove</button><span className="text-gray-900">{money(lineAmount(l), cur)}</span></div>}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-5"><button onClick={() => add(false)} className={textButton}>Add goods</button><button onClick={() => add(true)} className={textButton}>Add a service</button></div>
        </section>

        <section>
          <Heading>Supplier</Heading>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Who is it from?"><select value={f.supplierId} onChange={e => choose({ supplierId: e.target.value, siteId: "" })} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            {choice && <SitePick choice={choice} value={f.siteId} onChange={siteId => choose({ siteId })} deliverTo={f.address} />}
            <Field label="Currency"><select value={cur} disabled={!!chosen} onChange={e => setOwn({ ...own, currency: e.target.value })} className={field}>{[...new Set([cur, ...currencies])].map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="How to send it"><select value={method} onChange={e => setOwn({ ...own, method: e.target.value, to: undefined })} className={field}><option value="EMAIL">Email</option><option value="CXML">cXML, straight to their system</option><option value="MANUAL">I&apos;ll send it myself</option></select></Field>
            {method !== "MANUAL" && <Field label={method === "CXML" ? "Supplier's cXML address" : "Supplier's email"}><input type={method === "CXML" ? "url" : "email"} value={to} onChange={e => setOwn({ ...own, to: e.target.value })} className={field} /></Field>}
            <Field label="Payment terms (optional)"><input value={terms} maxLength={120} onChange={e => setOwn({ ...own, terms: e.target.value })} className={field} /></Field>
            <Field label={services ? "Finish by, if no dates above (optional)" : "Needed by (optional)"}><input type="date" value={f.date} onChange={set("date")} className={field} /></Field>
            <Field label={services ? "Where the work happens (optional)" : "Deliver to (optional)"} wide><input value={f.address} maxLength={500} onChange={set("address")} className={field} /></Field>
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
        <p className="text-2xl font-semibold text-gray-900">{money(total, cur)}</p>
        <p className="text-sm text-gray-600">{chosen ? `${chosen.number} is already approved, so you can send this as soon as it's created.` : method === "MANUAL" ? "It's approved like any other purchase, within your policies and budgets. You can send it once that's done." : "It's approved like any other purchase, within your policies and budgets, then goes to the supplier by itself."}</p>
      </aside>
    </div>
  );
}
