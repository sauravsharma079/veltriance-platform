"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Warn } from "@/components/IntakeAssistant";
import { Err, Field, field, primary, secondary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { request } from "@/lib/request";
import type { SupplierReply } from "@/lib/supplier-assist";
import { EMPTY_SUPPLIER, type Next, type SupplierDraft } from "@/lib/supplier-draft";

/** Describe or paste a supplier and the form fills itself in. Checks they aren't here already, and says what happens next. */
export function NewSupplier({ buyer, canInvite, countries, categories, steps, say }: { buyer: boolean; canInvite: boolean; countries: string[]; categories: string[]; steps: Next[]; say?: string }) {
  const router = useRouter();
  const { run, error, busy, sending } = useAction();
  const [f, setF] = useState<SupplierDraft>(EMPTY_SUPPLIER);
  const [text, setText] = useState(say ?? "");
  const [reading, setReading] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const [known, setKnown] = useState<Omit<SupplierReply, "draft" | "unread" | "otherEmails">>({ same: [], similar: [], emailProblem: null, steps });
  const [others, setOthers] = useState<string[]>([]);
  const [made, setMade] = useState<{ id: string; note: string } | null>(null);
  const latest = useRef(0), first = useRef(false), form = useRef<HTMLFormElement>(null);
  const set = (k: keyof SupplierDraft) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }));

  /** With words, reads them into the form. Without, only checks what's in it. An answer that's been overtaken is dropped. */
  const ask = useCallback(async (draft: SupplierDraft, words?: string) => {
    const n = ++latest.current;
    if (words) { setReading(true); setSaid(null); }
    const res = await request("/api/suppliers/assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft, ...(words && { text: words }) }) });
    const r = await res.json().catch(() => null) as (SupplierReply & { error?: string }) | null;
    if (words) setReading(false);
    if (n !== latest.current) return;
    if (!res.ok || !r?.draft) { if (words) setSaid({ bad: true, text: r?.error ?? "I couldn't read that just now. Fill in the form yourself, or try again." }); return; }
    setKnown({ same: r.same, similar: r.similar, emailProblem: r.emailProblem, steps: r.steps });
    if (!words) return;
    setF(r.draft);
    setOthers(r.draft.contactEmail ? r.otherEmails : []);
    if (r.unread) return setSaid({ bad: true, text: r.otherEmails.length > 1 ? "That seems to be about more than one supplier. Add them one at a time." : "I couldn't find anything new in that. Fill in the form below." });
    setText("");
    if (r.same.length) return;
    const open = ([["name", "their name"], ["category", "what they supply"], ["businessJustification", "why you need them"]] as const).filter(([k]) => !r.draft[k].trim()).map(([, w]) => w);
    setSaid({ bad: false, text: open.length ? `Filled in what I could. Still needed: ${open.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "Filled in. Check it before you continue." });
    if (open.length) setTimeout(() => form.current?.querySelector<HTMLInputElement>(":invalid:not(form)")?.focus(), 0);
  }, []);

  useEffect(() => {
    if (first.current || !say?.trim()) return;
    first.current = true;
    window.history.replaceState(null, "", "/dashboard/suppliers/new");
    ask(EMPTY_SUPPLIER, say.trim());
  }, [say, ask]);

  async function save(invite: boolean) {
    if (!form.current?.reportValidity()) return;
    const r = await run(invite ? "invite" : "add", { url: "/api/suppliers", body: f });
    if (!r) return;
    const id = (r.supplier as { id: string }).id;
    if (invite) {
      const sent = (await run("invite", { url: `/api/suppliers/${id}/onboarding-invite` }))?.invite as { emailed: boolean; emailNote?: string } | undefined;
      // They're on file either way, so don't leave the form up to be sent twice.
      if (!sent?.emailed) return setMade({ id, note: sent?.emailNote ?? "the email couldn't be sent" });
    }
    router.push(`/dashboard/suppliers/${id}`);
  }

  if (made) return <div role="alert" className="mt-6 max-w-2xl rounded-xl border border-amber-300 bg-white p-5 text-sm text-gray-700"><p>{f.name} was added, but the invitation didn&apos;t go out: {made.note}. Open the supplier to check the address and send it again.</p><button onClick={() => router.push(`/dashboard/suppliers/${made.id}`)} className={`mt-4 ${primary}`}>Open {f.name}</button></div>;
  const stop = known.same.length > 0, off = busy || reading || stop, invites = canInvite && !!f.contactEmail.trim();
  return (
    <div className="mt-6 grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 max-w-2xl">
        <form onSubmit={e => { e.preventDefault(); if (text.trim() && !reading) ask(f, text.trim()); }} className="rounded-xl border border-gray-300 bg-white focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
          <label htmlFor="describe" className="block px-4 pt-3 text-sm font-medium text-gray-900">Tell us about them, or paste their email signature or quote</label>
          <textarea id="describe" rows={3} maxLength={4000} value={text} onChange={e => setText(e.target.value)} placeholder="Nova Systems in Pune, laptops for the new design team. Contact Ravi, ravi@novasystems.example"
            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            className="block w-full resize-none bg-transparent px-4 pt-2 text-[15px] leading-relaxed text-gray-900 outline-none placeholder:text-gray-400" />
          <div className="flex justify-end p-2"><button disabled={!text.trim() || reading || busy} className={secondary}>{reading ? "Reading…" : "Fill in the form"}</button></div>
        </form>
        {said && <p role="status" className={`mt-3 text-sm ${said.bad ? "text-red-700" : "text-gray-600"}`}>{said.text}</p>}

        <form ref={form} onSubmit={e => { e.preventDefault(); if (!off) save(invites); }} className="mt-6 rounded-xl border border-gray-200 bg-white p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name" wide><input required maxLength={200} value={f.name} onChange={set("name")} onBlur={() => ask(f)} className={field} /></Field>
            {(stop || known.similar.length > 0) && (
              <div className="sm:col-span-2"><Warn as="p">
                {stop ? <>{known.same[0].name} is already on file ({known.same[0].status.toLowerCase()}), so there&apos;s no need to add them. <Link href={`/dashboard/suppliers/${known.same[0].id}`} className="font-medium text-brand underline underline-offset-2">Open {known.same[0].name}</Link></>
                  : <>Is it one of these? {known.similar.map((s, i) => <span key={s.id}>{i > 0 && ", "}<Link href={`/dashboard/suppliers/${s.id}`} target="_blank" className="font-medium text-brand underline underline-offset-2">{s.name}</Link> ({s.status.toLowerCase()})</span>)}. If not, carry on.</>}
              </Warn></div>
            )}
            <Field label="What they supply"><input required list="supplier-categories" maxLength={200} value={f.category} onChange={set("category")} className={field} /><datalist id="supplier-categories">{categories.map(c => <option key={c} value={c} />)}</datalist></Field>
            <Field label="Country (optional)"><select value={f.country} onChange={set("country")} className={field}><option value="">They can choose it</option>{countries.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Contact name (optional)"><input maxLength={200} value={f.contactName} onChange={set("contactName")} className={field} /></Field>
            <Field label="Contact email (if you have it)"><input type="email" maxLength={200} value={f.contactEmail} onChange={e => { setOthers([]); set("contactEmail")(e); }} onBlur={() => ask(f)} className={field} /></Field>
            {others.length > 0 && <div className="sm:col-span-2"><Warn as="p">There was more than one address in that. Their onboarding link, where bank details are entered, goes to {f.contactEmail}. Check that&apos;s really theirs, or use {others.map((x, i) => <span key={x}>{i > 0 && " or "}<button type="button" onClick={() => { setOthers([]); const next = { ...f, contactEmail: x }; setF(next); ask(next); }} className="break-all font-medium text-brand underline underline-offset-2">{x}</button></span>)}.</Warn></div>}
            {known.emailProblem && <div className="sm:col-span-2"><Err>{known.emailProblem}</Err></div>}
            <Field label="Why do we need them?" wide><textarea required rows={2} maxLength={2000} value={f.businessJustification} onChange={set("businessJustification")} className={field} /></Field>
            {(f.contactPhone || f.website || f.city) && <><Field label="Phone"><input maxLength={50} value={f.contactPhone} onChange={set("contactPhone")} className={field} /></Field><Field label="Website"><input maxLength={200} value={f.website} onChange={set("website")} className={field} /></Field><Field label="City"><input maxLength={200} value={f.city} onChange={set("city")} className={field} /></Field></>}
          </div>
          <Err>{error}</Err>
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button disabled={off} className={primary}>{sending === "invite" ? "Sending…" : sending === "add" && !invites ? "Adding…" : invites ? "Add and send invitation" : buyer ? "Add supplier" : "Ask for this supplier"}</button>
            {invites && <button type="button" disabled={off} onClick={() => save(false)} className={secondary}>{sending === "add" ? "Adding…" : "Add without inviting"}</button>}
          </div>
        </form>
      </div>
      <aside className="h-fit lg:sticky lg:top-6">
        <h2 className="text-sm font-semibold text-gray-900">What happens next</h2>
        <ol className="mt-3 space-y-3">
          {known.steps.map((x, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span aria-hidden="true" className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span>
              <div className="min-w-0"><p className="break-words font-medium text-gray-900">{x.title}</p>{x.detail && <p className="break-words text-gray-500">{x.detail}</p>}</div>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
