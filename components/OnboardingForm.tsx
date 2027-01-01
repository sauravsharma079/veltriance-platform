"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Err, Field, field, primary, secondary } from "@/components/FormParts";
import { CouldntLoad } from "@/components/LoadProblem";
import { OnboardingSites } from "@/components/OnboardingSites";
import { day } from "@/lib/format";
import type { OnboardingFormData } from "@/lib/onboarding-form";
import { request } from "@/lib/request";

// Dates arrive as text once they've been through the network.
type Data = Omit<OnboardingFormData, "supplier"> & { supplier: Omit<OnboardingFormData["supplier"], "submittedAt"> & { submittedAt: string | null } };
const DOC_WORDS: Record<string, string> = { PENDING: "received", VERIFIED: "accepted", REJECTED: "not accepted", EXPIRED: "expired" };
const KINDS = ["Private Limited Company", "Public Limited Company", "Partnership / LLP", "Sole Proprietorship", "Other"];
const off = `${field} disabled:bg-gray-50 disabled:text-gray-500`;

/**
 * The onboarding form. The supplier fills it in through their own link (`own`); Procurement can fill in the same form for one who can't.
 * Each section is saved on its own, so nothing is lost if they stop halfway.
 */
export function OnboardingForm({ url, upload: uploadUrl, own, gone }: { url: string; upload: string; own: boolean; gone: ReactNode }) {
  const [d, setD] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "gone" | "broken" | "ready">("loading");
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [country, setCountry] = useState("");
  const [decl, setDecl] = useState<Record<string, boolean | null>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ at: string; ok: boolean; text: string } | null>(null);
  const filled = useRef(false);

  const load = useCallback(async () => {
    const res = await request(url), data: Data | null = res.ok ? await res.json().catch(() => null) : null;
    if (!data) return setState(s => (s === "ready" ? s : res.status < 500 && !res.ok ? "gone" : "broken"));
    setD(data); setState("ready");
    // What someone is still typing in another section stays as it is.
    if (!filled.current) { filled.current = true; setForm(data.profile); setCountry(data.supplier.country); setDecl(data.declarations.values); setAnswers(Object.fromEntries(data.questions.map(q => [q.fieldKey, q.value]))); }
  }, [url]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
  useEffect(() => { load(); }, [load]);

  async function send(at: string, to: string, init: RequestInit, done: (r: Record<string, unknown>) => { ok: boolean; text: string }) {
    setBusy(at); setMsg(null);
    const res = await request(to, { method: "POST", ...init }), r = await res.json().catch(() => null);
    if (res.ok) await load();
    setBusy(null);
    setMsg({ at, ...(res.ok ? done(r ?? {}) : { ok: false, text: r?.error ?? "That didn't go through. Please try again." }) });
  }
  const save = (at: string, body: object, text: string) => send(at, url, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, () => ({ ok: true, text }));
  function upload(type: string, file: File, expiry: string) {
    const body = new FormData(); body.append("file", file); body.append("type", type); if (expiry) body.append("expiryDate", expiry);
    send(`doc:${type}`, uploadUrl, { body }, r => { const scan = r.scan as { passed?: boolean; notes?: string[] } | undefined; return scan?.passed === false ? { ok: false, text: `Uploaded, but please check it: ${(scan.notes ?? []).join(" ")}` } : { ok: true, text: "Uploaded." }; });
  }

  if (state === "gone") return <>{gone}</>;
  if (state === "broken") return <CouldntLoad />;
  if (!d) return <p className="text-sm text-gray-500">Loading…</p>;

  const edit = d.supplier.canEdit, { checklist: cl, requirements: rq } = d, str = (k: string) => String(form[k] ?? "");
  const set = (k: string, v: string | boolean) => setForm(f => ({ ...f, [k]: v }));
  const Told = (at: string) => (msg?.at === at ? msg.ok ? <p role="status" className="mt-3 flex items-center gap-1.5 text-sm text-good"><Check className="size-4" />{msg.text}</p> : <Err>{msg.text}</Err> : null);
  // Plain functions returning JSX, not components: a component defined here would be made anew on every keystroke and lose focus.
  const box = (f: { key: string; label: string; placeholder?: string; helpText?: string }) => <Field key={f.key} label={f.label}><input disabled={!edit} value={str(f.key)} placeholder={f.placeholder} onChange={e => set(f.key, e.target.value)} className={off} />{f.helpText && <span className="mt-1 block text-xs text-gray-500">{f.helpText}</span>}</Field>;
  const section = (title: string, body: ReactNode, note?: string) => <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6"><h2 className="text-base font-semibold text-gray-900">{title}</h2>{note && <p className="mt-1 text-sm text-gray-600">{note}</p>}{body}</section>;
  const kinds = !str("businessType") || KINDS.includes(str("businessType")) ? KINDS : [str("businessType"), ...KINDS];
  const groups = [...new Set(cl.missing.map(m => m.group))];

  return (
    <div className="space-y-5">
      {d.supplier.status === "ACTIVE" && <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-900">{own ? "You're approved as a supplier. There's nothing more to fill in." : `${d.supplier.name} is approved, so this form is closed.`}</p>}
      {edit && (
        <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <p className="text-base font-semibold text-gray-900">{d.supplier.submittedAt && own ? `Sent to ${d.organization} on ${day(new Date(d.supplier.submittedAt))}` : cl.missing.length === 0 ? "Everything needed is here" : `${cl.missing.length} thing${cl.missing.length === 1 ? "" : "s"} still needed`}</p>
          <div role="progressbar" aria-label="How much is filled in" aria-valuenow={cl.percent} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-200"><div className="h-full rounded-full bg-good transition-all" style={{ width: `${cl.percent}%` }} /></div>
          {d.supplier.submittedAt && own && <p className="mt-3 text-sm text-gray-600">They&apos;re reviewing it. You can still change something if they ask you to.</p>}
          {groups.length > 0 && <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">{groups.map(g => <div key={g}><dt className="font-medium text-gray-900">{g === "Risk declarations" ? "Statements" : g}</dt><dd className="mt-0.5 text-gray-600">{g === "Risk declarations" ? `${cl.missing.filter(m => m.group === g).length} to answer` : cl.missing.filter(m => m.group === g).map(m => (m.detail ? `${m.label} (${m.detail})` : m.label)).join(", ")}</dd></div>)}</dl>}
        </section>
      )}

      {section("Company, tax and bank", (
        <form onSubmit={e => { e.preventDefault(); save("details", { action: "save_details", country, fields: form }, "Saved."); }}>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Country of registration"><select disabled={!edit} value={country} onChange={e => setCountry(e.target.value)} className={off}>{d.countries.map(c => <option key={c}>{c}</option>)}</select>{country !== d.supplier.country && <span className="mt-1 block text-xs text-gray-600">Save to see what {country} needs.</span>}</Field>
            {box({ key: "legalName", label: "Legal company name" })}
            <Field label="Type of business"><select disabled={!edit} value={str("businessType")} onChange={e => set("businessType", e.target.value)} className={off}><option value="">Choose one</option>{kinds.map(t => <option key={t}>{t}</option>)}</select></Field>
            {rq.taxFields.map(box)}
          </div>
          <h3 className="mt-6 text-sm font-semibold text-gray-900">Bank account</h3>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">{box({ key: "beneficiaryName", label: "Account holder's name" })}{rq.bankFields.map(box)}</div>
          <h3 className="mt-6 text-sm font-semibold text-gray-900">Registered address</h3>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">{box({ key: "regAddressLine1", label: "Address" })}{box({ key: "regCity", label: "City" })}{box({ key: "regState", label: "State or region" })}{box({ key: "regPostal", label: "Postal code" })}</div>
          <fieldset disabled={!edit} className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-700"><legend className="mb-2 text-sm text-gray-600">Tick any that apply</legend>{[["womenOwned", "Women-owned"], ["minorityOwned", "Minority-owned"], ["smallBusiness", "Small business"]].map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={!!form[k]} onChange={e => set(k, e.target.checked)} className="size-4 accent-brand" />{l}</label>)}</fieldset>
          {edit && <button disabled={!!busy} className={`mt-6 ${primary}`}>{busy === "details" ? "Saving…" : "Save"}</button>}
          {Told("details")}
        </form>
      ))}

      {(edit || d.sites.list.length > 0) && section("Other sites", (
        <OnboardingSites key={d.sites.list.map(s => s.id).join()} start={d.sites.list} main={d.sites.mainTakesOrders} edit={edit} own={own} country={d.supplier.country === "Other" ? "" : d.supplier.country} busy={!!busy} saving={busy === "sites"} onSave={(sites, mainTakesOrders) => save("sites", { action: "save_sites", sites, mainTakesOrders }, "Saved.")} told={Told("sites")} />
      ), own ? `Only if ${d.organization} should order from, or goods ship from, somewhere other than your main address. You're paid into the account above, whichever site an order goes to.` : "Only if you order from, or goods ship from, somewhere other than their main address.")}

      {section("Documents", (
        <ul className="mt-3 divide-y divide-gray-200 border-t border-gray-200">
          {rq.docs.map(x => {
            const mine = d.documents.filter(y => y.type === x.type), wrong = cl.items.find(i => i.key === `doc:${x.type}` && i.status === "invalid");
            return (
              <li key={x.type} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 text-sm"><p className="font-medium text-gray-900">{x.label}{!x.required && <span className="font-normal text-gray-500"> (optional)</span>}</p>{mine.map(y => <p key={y.id} className="break-words text-gray-500">{y.name}, {DOC_WORDS[y.status] ?? "received"}</p>)}{wrong?.detail && <p className="text-red-700">{wrong.detail}</p>}</div>
                  {edit && <Upload label={x.label} again={mine.length > 0} busy={busy === `doc:${x.type}`} off={!!busy} onFile={(f, exp) => upload(x.type, f, exp)} />}
                </div>
                {Told(`doc:${x.type}`)}
              </li>
            );
          })}
        </ul>
      ), "PDF, JPG or PNG, up to 4 MB each.")}

      {section(own ? "Your statements" : "Their statements", (
        <form onSubmit={e => { e.preventDefault(); save("decl", { action: "save_declarations", values: Object.fromEntries(Object.entries(decl).filter(([, v]) => v !== null)) }, "Saved."); }}>
          <div className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
            {d.declarations.defs.map(x => (
              <fieldset key={x.key} disabled={!edit} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 text-sm text-gray-900"><legend className="sr-only">{x.label}</legend><span aria-hidden="true" className="min-w-0">{x.label}</span>
                <span className="flex shrink-0 gap-5">{[true, false].map(v => <label key={String(v)} className="flex items-center gap-2"><input type="radio" name={x.key} checked={decl[x.key] === v} onChange={() => setDecl(o => ({ ...o, [x.key]: v }))} className="size-4 accent-brand" />{v ? "Yes" : "No"}</label>)}</span>
              </fieldset>
            ))}
          </div>
          {edit && <button disabled={!!busy || Object.values(decl).every(v => v === null)} className={`mt-5 ${primary}`}>{busy === "decl" ? "Saving…" : "Save"}</button>}
          {Told("decl")}
        </form>
      ), own ? "These are your own statements, and they may be checked." : "Answer only what the supplier has told you. These count towards their risk rating.")}

      {d.questions.length > 0 && section(own ? `Questions from ${d.organization}` : "Your own questions", (
        <form onSubmit={e => { e.preventDefault(); save("answers", { action: "save_answers", answers }, "Saved."); }}>
          <div className="mt-4 space-y-4">{d.questions.map(q => { const on = (e: { target: { value: string } }) => setAnswers(a => ({ ...a, [q.fieldKey]: e.target.value })), v = answers[q.fieldKey] ?? ""; return <Field key={q.fieldKey} label={`${q.name}${q.required ? "" : " (optional)"}`}>{q.options.length ? <select disabled={!edit} value={v} onChange={on} className={off}><option value="">Choose one</option>{q.options.map(o => <option key={o}>{o}</option>)}</select> : <input disabled={!edit} value={v} onChange={on} className={off} />}{q.helpText && <span className="mt-1 block text-xs text-gray-500">{q.helpText}</span>}</Field>; })}</div>
          {edit && <button disabled={!!busy} className={`mt-5 ${primary}`}>{busy === "answers" ? "Saving…" : "Save"}</button>}
          {Told("answers")}
        </form>
      ))}

      {own && edit && !d.supplier.submittedAt && section("Send it for review", <><button disabled={!!busy || !cl.readyForReview} onClick={() => save("submit", { action: "submit" }, "Sent. Thank you.")} className={`mt-4 ${primary}`}>{busy === "submit" ? "Sending…" : `Send to ${d.organization}`}</button>{Told("submit")}</>, cl.readyForReview ? "Everything needed is here." : "You can send it once everything listed at the top is filled in.")}
    </div>
  );
}

function Upload({ label, again, busy, off: stop, onFile }: { label: string; again: boolean; busy: boolean; off: boolean; onFile: (f: File, expiry: string) => void }) {
  const [expiry, setExpiry] = useState(""), pick = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-end gap-2.5">
      <label className="text-xs text-gray-600">Valid until (if it says)<input type="date" value={expiry} onChange={e => setExpiry(e.target.value)} className="mt-1 block h-10 rounded-lg border border-gray-300 px-2.5 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand" /></label>
      <button type="button" disabled={stop} onClick={() => pick.current?.click()} aria-label={`Upload ${label}`} className={secondary}>{busy ? "Uploading…" : again ? "Upload another" : "Upload"}</button>
      <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f, expiry); }} />
    </div>
  );
}
