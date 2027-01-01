"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton, AskReason } from "@/components/FormParts";
import { Exposure } from "@/components/risk/Meter";
import { Questions, type Asked } from "@/components/risk/Questions";
import { useAction } from "@/components/useAction";
import { request } from "@/lib/request";
import { complete, EXPOSURE_WORDS, exposureOf, FACTORS, type Level, type Profile } from "@/lib/tprm/exposure";
import { questionsFor } from "@/lib/tprm/questions";
import type { Answers, Checks, Decision, Gap } from "@/lib/tprm/score";

/** What they do for us. The result shows as it's filled in, so it's clear what each answer leads to. */
export function ExposureForm({ supplierId, start, label, onDone }: { supplierId: string; start: Partial<Profile>; label: string; onDone?: () => void }) {
  const { run, error, busy } = useAction(), [p, setP] = useState<Partial<Profile>>(start), e = exposureOf(p), full = complete(p);
  return (
    <form onSubmit={async ev => { ev.preventDefault(); if (await run("save", { url: `/api/suppliers/${supplierId}/assessments`, body: p })) onDone?.(); }} className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-6 rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <Field label="What do they do for you? (optional)"><input value={p.does ?? ""} maxLength={500} onChange={x => setP({ ...p, does: x.target.value })} placeholder="Such as: runs our payroll every month" className={field} /></Field>
        {FACTORS.map(f => <fieldset key={f.key}><legend className="text-sm font-medium text-gray-900">{f.label}</legend><div className="mt-2 flex flex-wrap gap-2">{f.choices.map(c => <label key={c.value} className={`cursor-pointer rounded-lg border px-3.5 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${p[f.key] === c.value ? "border-brand bg-brand-tint font-medium text-brand" : "border-gray-300 text-gray-700 hover:border-gray-400"}`}><input type="radio" name={f.key} checked={p[f.key] === c.value} onChange={() => setP({ ...p, [f.key]: c.value })} className="sr-only" />{c.label}</label>)}</div></fieldset>)}
        <Err>{error}</Err>
        <div className="flex flex-wrap items-center gap-4"><button disabled={busy || !full} className={primary}>{busy ? "Saving…" : label}</button>{!full && <p className="text-sm text-gray-600">Answer all {FACTORS.length} to go on.</p>}{onDone && <button type="button" onClick={onDone} className={textButton}>Cancel</button>}</div>
      </div>
      <aside aria-live="polite" className="rounded-xl bg-brand-soft p-5 text-sm lg:sticky lg:top-4">
        <h3 className="font-medium text-gray-900">How much harm they could do</h3>
        {full ? <><p className="mt-2 flex items-center gap-2 text-lg font-semibold text-gray-900"><Exposure level={e.level} words={false} />{EXPOSURE_WORDS[e.level]} exposure</p>{e.because.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-4 text-gray-700">{e.because.map(b => <li key={b}>{b}</li>)}</ul>}<p className="mt-4 text-gray-600">{e.level === "LOW" ? `You can decide without asking them anything, or send ${questionsFor(p, e.level).length} short questions.` : `They'll get ${questionsFor(p, e.level).length} questions that fit what they do.`}</p></> : <p className="mt-2 text-gray-600">This works itself out from your answers.</p>}
      </aside>
    </form>
  );
}

/** The open assessment before the answers are in: change what they do, send it, answer for them, or decide if it hardly matters. */
export function Draft({ supplierId, id, profile, exposure, email, asked, answers, lowDecide }: { supplierId: string; id: string; profile: Profile; exposure: Level; email: string | null; asked: Asked[]; answers: Answers; lowDecide: React.ReactNode }) {
  const url = `/api/suppliers/${supplierId}/assessments/${id}`, { run, error, busy, sending } = useAction(), [mode, setMode] = useState<"choose" | "edit" | "answer">("choose"), [days, setDays] = useState("14"), filled = asked.filter(q => answers[q.id]).length;
  const patch = async (body: object) => { const res = await request(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), r = await res.json().catch(() => null); return res.ok ? null : (r?.error as string) ?? "That didn't save. Please try again."; };
  if (mode === "edit") return <ExposureForm supplierId={supplierId} start={profile} label="Save" onDone={() => setMode("choose")} />;
  if (mode === "answer") return <div><button type="button" onClick={() => { setMode("choose"); run("refresh"); }} className={`${textButton} mb-3`}>Back</button><p className="mb-2 max-w-[70ch] text-sm text-gray-600">Answer only what they&apos;ve told you or shown you. Your name is recorded as the one who filled this in.{(exposure === "HIGH" || exposure === "CRITICAL") && " Because their exposure is high, someone else will have to make the decision."}</p><Questions asked={asked} start={answers} submitLabel="Finish and review" save={a => patch({ action: "answers", answers: a })} submit={async a => { if (Object.keys(a).length) { const wrong = await patch({ action: "answers", answers: a }); if (wrong) return wrong; } return (await run("submit", { url, method: "PATCH", body: { action: "submit" } })) ? null : "It couldn't be finished. Check that every question has an answer."; }} /></div>;
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4"><h2 className="flex items-center gap-2.5 text-base font-semibold text-gray-900"><Exposure level={exposure} words={false} />{EXPOSURE_WORDS[exposure]} exposure</h2><button type="button" onClick={() => setMode("edit")} className={textButton}>Change what they do for you</button></div>
        {profile.does && <p className="mt-2 text-sm text-gray-900">{profile.does}</p>}
        <p className="mt-2 text-sm text-gray-600">{exposureOf(profile).because.join(". ") || "Nothing they do for you could hurt you much"}.</p>
      </section>
      <section className="rounded-xl border border-brand/25 bg-white p-5">
        <h2 className="text-base font-semibold text-gray-900">Get the answers</h2>
        <p className="mt-1 max-w-[70ch] text-sm text-gray-600">{asked.length} questions fit this supplier.{filled > 0 && ` ${filled} ${filled === 1 ? "is" : "are"} already filled in, and can be checked or changed.`}</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="Answer within"><select value={days} onChange={e => setDays(e.target.value)} className={`${field} w-32`}>{[["7", "1 week"], ["14", "2 weeks"], ["30", "30 days"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <button disabled={busy || !email} onClick={() => run("send", { url, method: "PATCH", body: { action: "send", days: Number(days) } })} className={primary}>{sending === "send" ? "Sending…" : "Send to the supplier"}</button>
          <button disabled={busy} onClick={() => setMode("answer")} className={secondary}>Answer for them</button>
        </div>
        <p className="mt-3 text-sm text-gray-600">{email ? <>Goes to <span className="break-all font-medium text-gray-900">{email}</span> with a private link. They&apos;re reminded every 5 days, up to three times.</> : "They have no contact email yet. Add one on their supplier page, or answer for them."}</p>
        <Err>{error}</Err>
      </section>
      {lowDecide}
    </div>
  );
}

export function Sent({ supplierId, id, to }: { supplierId: string; id: string; to: string | null }) {
  const url = `/api/suppliers/${supplierId}/assessments/${id}`, { run, error, busy, sending } = useAction();
  return <div className="mt-4"><div className="flex flex-wrap gap-2.5"><button disabled={busy} onClick={() => run("send", { url, method: "PATCH", body: { action: "send" } })} className={secondary}>{sending === "send" ? "Sending…" : "Remind them now"}</button><button disabled={busy} onClick={() => run("recall", { url, method: "PATCH", body: { action: "recall" } })} className={secondary}>{sending === "recall" ? "Taking it back…" : "Take it back"}</button></div><p className="mt-3 text-sm text-gray-600">A reminder goes to {to ?? "their contact"} with a new link, and the earlier one stops working. Taking it back keeps the answers they&apos;ve given.</p><Err>{error}</Err></div>;
}
export function Cancel({ supplierId, id }: { supplierId: string; id: string }) {
  const { run, error, busy } = useAction(), [sure, setSure] = useState(false), url = `/api/suppliers/${supplierId}/assessments/${id}`;
  return <div className="text-sm">{sure ? <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-gray-600">This ends the assessment without a decision.<button disabled={busy} onClick={() => run("cancel", { url, method: "PATCH", body: { action: "cancel" } })} className={`${textButton} !text-red-700`}>End it</button><button disabled={busy} onClick={() => setSure(false)} className={textButton}>Keep it</button></p> : <button onClick={() => setSure(true)} className={`${textButton} !text-gray-600`}>End this assessment</button>}<Err>{error}</Err></div>;
}

/** Things a supplier wouldn't tell us, looked up by a person. */
export function OurChecks({ supplierId, id, checks, list }: { supplierId: string; id: string; checks: Checks; list: { id: string; label: string; help: string; clear: string; concern: string }[] }) {
  const { run, error, busy } = useAction(), [open, setOpen] = useState<string | null>(null), [result, setResult] = useState<"CLEAR" | "CONCERN" | null>(null), [note, setNote] = useState("");
  const url = `/api/suppliers/${supplierId}/assessments/${id}`, save = async (c: string, r: string | null) => { if (await run(c, { url, method: "PATCH", body: { action: "check", id: c, result: r, note } })) { setOpen(null); setResult(null); setNote(""); } };
  return (
    <section className="rounded-xl border border-gray-200 bg-white px-5 pb-1 pt-4">
      <h2 className="text-base font-semibold text-gray-900">Your own checks</h2><p className="mt-0.5 text-sm text-gray-600">Things a supplier might not tell you. Each one counts towards their rating.</p>
      <ul className="mt-2 divide-y divide-gray-100">{list.map(c => { const x = checks[c.id]; return (
        <li key={c.id} className="py-3.5 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><div className="min-w-0"><p className="font-medium text-gray-900">{c.label}</p><p className={x?.result === "CONCERN" ? "text-red-700" : "text-gray-600"}>{x ? `${x.result === "CONCERN" ? c.concern : c.clear}, ${x.by}` : c.help}</p>{x?.note && <p className="break-words text-gray-600">{x.note}</p>}</div>{open !== c.id && <button onClick={() => { setOpen(c.id); setResult(x?.result ?? null); setNote(x?.note ?? ""); }} className={textButton}>{x ? "Change" : "Record what you found"}</button>}</div>
          {open === c.id && <div className="mt-3"><div className="flex flex-wrap gap-2">{([["CLEAR", c.clear], ["CONCERN", c.concern]] as const).map(([v, l]) => <label key={v} className={`cursor-pointer rounded-lg border px-3.5 py-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${result === v ? "border-brand bg-brand-tint font-medium text-brand" : "border-gray-300 text-gray-700"}`}><input type="radio" name={`check-${c.id}`} checked={result === v} onChange={() => setResult(v)} className="sr-only" />{l}</label>)}</div><div className="mt-3"><Field label="What you looked at, and what you saw"><input value={note} maxLength={500} onChange={e => setNote(e.target.value)} className={field} /></Field></div><div className="mt-3 flex gap-2.5"><button disabled={busy || !result} onClick={() => save(c.id, result)} className={primary}>{busy ? "Saving…" : "Save"}</button><button disabled={busy} onClick={() => setOpen(null)} className={secondary}>Cancel</button></div></div>}
        </li>
      ); })}</ul>
      <Err>{error}</Err>
    </section>
  );
}

const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
/** Everything needed to decide, filled in from the answers. Someone only has to agree, or change it. */
export function Decide({ supplierId, id, gaps, suggested, why, people, blocked, own, canTell, back }: { supplierId: string; id: string; gaps: Gap[]; suggested: Decision; why: string; people: { id: string; name: string }[]; blocked: string | null; /** Answered by a colleague, so it goes back to a draft. */ own: boolean; canTell: boolean; /** There are answers to send back. */ back: boolean }) {
  const url = `/api/suppliers/${supplierId}/assessments/${id}`, { run, error, busy } = useAction(), [decision, setDecision] = useState<Decision>(suggested), [note, setNote] = useState(""), [tell, setTell] = useState(true), [said, setSaid] = useState<string | null>(null);
  const [fix, setFix] = useState(() => gaps.map(g => ({ questionId: g.questionId, on: true, severity: g.severity, dueDate: inDays(g.fixInDays), ownerId: "" }))), chosen = decision === "DECLINED" ? [] : fix.filter(f => f.on);
  const change = (q: string, x: object) => setFix(all => all.map(f => (f.questionId === q ? { ...f, ...x } : f)));
  async function go() {
    const r = await run("decide", { url, method: "PATCH", body: { action: "decide", decision, note, tell: tell && canTell, fix: chosen.map(({ questionId, severity, dueDate, ownerId }) => ({ questionId, severity, dueDate, ownerId: ownerId || null })) } });
    if (r && r.emailNote) setSaid(`Decided, but the email to the supplier didn't go out: ${r.emailNote}`);
  }
  if (blocked) return <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"><p>{blocked}</p><button disabled={busy} onClick={() => run("recall", { url, method: "PATCH", body: { action: "recall" } })} className={`${textButton} mt-2`}>Change the answers</button><Err>{error}</Err></section>;
  return (
    <div className="space-y-6">
      {gaps.length > 0 && decision !== "DECLINED" && (
        <section className="rounded-xl border border-gray-200 bg-white px-5 pb-1 pt-4">
          <h2 className="text-base font-semibold text-gray-900">What falls short</h2><p className="mt-0.5 text-sm text-gray-600">Each one you keep ticked becomes a problem to fix, with a date and someone to follow it up.</p>
          <ul className="mt-2 divide-y divide-gray-100">{gaps.map(g => { const f = fix.find(x => x.questionId === g.questionId)!; return (
            <li key={g.questionId} className="py-3.5 text-sm"><label className="flex items-start gap-3"><input type="checkbox" checked={f.on} onChange={e => change(g.questionId, { on: e.target.checked })} className="mt-0.5 size-4 accent-brand" /><span className="min-w-0"><span className="block font-medium text-gray-900">{g.text}</span><span className="block text-gray-500">{g.area}{g.partly && ", partly in place"}</span>{g.note && <span className="block break-words text-gray-700">“{g.note}”</span>}</span></label>
              {f.on && <div className="ml-7 mt-2.5 flex flex-wrap gap-3"><label className="text-xs text-gray-600">How serious<select value={f.severity} onChange={e => change(g.questionId, { severity: e.target.value })} className={`${field} !mt-1`}><option value="LOW">Minor</option><option value="MEDIUM">Medium</option><option value="HIGH">Serious</option><option value="CRITICAL">Critical</option></select></label><label className="text-xs text-gray-600">Fix by<input type="date" value={f.dueDate} onChange={e => change(g.questionId, { dueDate: e.target.value })} className={`${field} !mt-1`} /></label><label className="text-xs text-gray-600">Who follows it up<select value={f.ownerId} onChange={e => change(g.questionId, { ownerId: e.target.value })} className={`${field} !mt-1`}><option value="">Nobody yet</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>}
            </li>
          ); })}</ul>
        </section>
      )}
      <section className="rounded-xl border border-brand/25 bg-white p-5">
        <h2 className="text-base font-semibold text-gray-900">Your decision</h2><p className="mt-1 text-sm text-gray-600">{why}</p>
        <fieldset className="mt-4 grid gap-2.5 sm:grid-cols-3"><legend className="sr-only">Decision</legend>{([["ACCEPTED", "Accept", "Use them as planned"], ["CONDITIONS", "Accept with conditions", "Use them while they put things right"], ["DECLINED", "Don't accept", "The risk is too high"]] as const).map(([v, l, d]) => <label key={v} className={`cursor-pointer rounded-lg border px-4 py-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${decision === v ? "border-brand bg-brand-soft" : "border-gray-300 hover:border-gray-400"}`}><input type="radio" name="decision" checked={decision === v} onChange={() => setDecision(v)} className="sr-only" /><span className={`block font-medium ${decision === v ? "text-brand" : "text-gray-900"}`}>{l}</span><span className="block text-gray-600">{d}</span>{v === suggested && <span className="mt-1 block text-xs text-gray-500">What the answers point to</span>}</label>)}</fieldset>
        <div className="mt-4"><Field label={decision === "ACCEPTED" ? "Why (optional)" : decision === "CONDITIONS" ? "What they have to do" : "Why not"}><textarea rows={2} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} className={field} /></Field></div>
        {chosen.length > 0 && canTell && <label className="mt-3 flex items-center gap-2.5 text-sm text-gray-700"><input type="checkbox" checked={tell} onChange={e => setTell(e.target.checked)} className="size-4 accent-brand" />Email the supplier the {chosen.length === 1 ? "thing" : `${chosen.length} things`} to put right</label>}
        {decision === "DECLINED" && <p className="mt-3 text-sm text-gray-600">This records the decision. It doesn&apos;t stop orders by itself: block them on their supplier page if it should.</p>}
        <Err>{error}</Err>{said && <p role="status" className="mt-3 text-sm text-amber-800">{said}</p>}
        <div className="mt-4 flex flex-wrap items-start gap-2.5"><button disabled={busy || (decision !== "ACCEPTED" && note.trim().length < 3) || chosen.some(f => !f.dueDate)} onClick={go} className={primary}>{busy ? "Saving…" : "Save the decision"}</button>{back && <AskReason label={own ? "Change the answers" : "Ask them to look again"} title={own ? "Change the answers?" : "Ask them to look again?"} note={own ? "It goes back to a draft, with the answers kept." : "They get a new link with your message, and their answers so far."} question={own ? "Why?" : "What should they look at?"} submit={own ? "Back to draft" : "Send it back"} field="note" call={{ url, method: "PATCH", body: { action: "back" } }} />}</div>
      </section>
    </div>
  );
}
/** Who fixes a problem, by when, and how. */
export function EditProblem({ supplierId, problem: p, people }: { supplierId: string; problem: { id: string; severity: string; status: string; plan: string | null; ownerId: string | null; dueDate: string }; people: { id: string; name: string }[] }) {
  const { run, error, busy } = useAction(), [open, setOpen] = useState(false), [f, setF] = useState({ severity: p.severity, status: p.status, plan: p.plan ?? "", ownerId: p.ownerId ?? "", dueDate: p.dueDate });
  if (!open) return <button onClick={() => setOpen(true)} className={textButton}>Update</button>;
  return (
    <div className="w-full rounded-xl border border-brand/25 bg-white p-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Where it stands"><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })} className={field}><option value="OPEN">Not started</option><option value="MITIGATING">Being fixed</option></select></Field>
        <Field label="Who follows it up"><select value={f.ownerId} onChange={e => setF({ ...f, ownerId: e.target.value })} className={field}><option value="">Nobody yet</option>{people.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Fix by"><input type="date" value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} className={field} /></Field>
        <Field label="How serious"><select value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })} className={field}><option value="LOW">Minor</option><option value="MEDIUM">Medium</option><option value="HIGH">Serious</option><option value="CRITICAL">Critical</option></select></Field>
        <div className="sm:col-span-2 lg:col-span-4"><Field label="What will be done about it"><textarea rows={2} maxLength={2000} value={f.plan} onChange={e => setF({ ...f, plan: e.target.value })} className={field} /></Field></div>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} onClick={async () => { if (await run("save", { url: `/api/suppliers/${supplierId}/findings/${p.id}`, method: "PATCH", body: { ...f, ownerId: f.ownerId || null, dueDate: f.dueDate || null } })) setOpen(false); }} className={primary}>{busy ? "Saving…" : "Save"}</button><button disabled={busy} onClick={() => setOpen(false)} className={secondary}>Cancel</button></div>
    </div>
  );
}
