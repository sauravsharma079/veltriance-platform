"use client";

import { useState } from "react";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

/** The two facts about a supplier that only a person can record. */
export function RiskFlags({ id, rated, critical, sanctions }: { id: string; rated: boolean; critical: boolean; sanctions: boolean }) {
  const { run, error, busy } = useAction();
  const url = `/api/suppliers/${id}/sanctions-confirm`;
  return (
    <div className="mt-5">
      <label className="flex items-start gap-2.5 text-sm text-gray-700"><input type="checkbox" disabled={busy} checked={critical} onChange={e => run("critical", { url: `/api/suppliers/${id}`, method: "PATCH", body: { businessCritical: e.target.checked } })} className="mt-0.5 size-4 accent-brand" />We depend on this supplier and couldn&apos;t easily replace them</label>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        {sanctions ? <AskReason link label="Clear the sanctions match" title="Clear the sanctions match?" note="The risk is worked out again. They stay blocked until someone sends them back to review." question="Why is it no longer a match?" submit="Clear it" call={{ url, body: { confirmed: false } }} />
          : <AskReason link red label="Record a sanctions match" title="Record a confirmed sanctions match?" note="This blocks the supplier straight away and sets their risk to critical, whatever else is on file." question="Which list, and how was it confirmed?" submit="Record and block" call={{ url, body: { confirmed: true } }} />}
        <button disabled={busy} onClick={() => run("again", { url: `/api/suppliers/${id}/risk-assessment` })} className={textButton}>{busy ? "Working…" : rated ? "Work it out again" : "Work out the rating"}</button>
      </div>
    </div>
  );
}

export function NewFinding({ id, domains }: { id: string; domains: string[] }) {
  const { run, error, busy } = useAction();
  const blank = { domain: "General", severity: "MEDIUM", description: "", dueDate: "" };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  if (!open) return <button onClick={() => setOpen(true)} className={textButton}>Record a problem</button>;
  return (
    <div className="w-full rounded-xl border border-brand/25 bg-white p-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-3"><Field label="What's wrong, and what needs to happen?"><textarea rows={2} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} className={field} /></Field></div>
        <Field label="Area"><select value={f.domain} onChange={e => setF({ ...f, domain: e.target.value })} className={field}>{["General", ...domains].map(d => <option key={d}>{d}</option>)}</select></Field>
        <Field label="How serious?"><select value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })} className={field}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option></select></Field>
        <Field label="Fix by"><input type="date" value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy || f.description.trim().length < 5} onClick={async () => { if (await run("add", { url: `/api/suppliers/${id}/findings`, body: { ...f, dueDate: f.dueDate || undefined } })) { setF(blank); setOpen(false); } }} className={primary}>{busy ? "Saving…" : "Record it"}</button><button disabled={busy} onClick={() => setOpen(false)} className={secondary}>Cancel</button></div>
    </div>
  );
}

export const CloseFinding = ({ id, findingId }: { id: string; findingId: string }) => <AskReason link label="Mark as fixed" title="Mark as fixed?" question="What shows it's fixed?" field="evidenceNote" submit="Mark as fixed" call={{ url: `/api/suppliers/${id}/findings/${findingId}`, method: "PATCH", body: { status: "CLOSED" } }} />;

export function AskException({ id, domains }: { id: string; domains: string[] }) {
  const { run, error, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ domain: "", justification: "" });
  if (!open) return <button onClick={() => setOpen(true)} className={textButton}>Ask to accept a risk</button>;
  return (
    <div className="w-full rounded-xl border border-brand/25 bg-white p-5">
      <p className="text-sm text-gray-600">Someone else in Procurement decides. If they agree, it lasts 12 months.</p>
      <div className="mt-4 grid gap-4">
        <Field label="Which risk?"><select value={f.domain} onChange={e => setF({ ...f, domain: e.target.value })} className={field}><option value="">In general</option>{domains.map(d => <option key={d}>{d}</option>)}</select></Field>
        <Field label="Why is it worth accepting?"><textarea rows={2} value={f.justification} onChange={e => setF({ ...f, justification: e.target.value })} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy || f.justification.trim().length < 10} onClick={async () => { if (await run("ask", { url: `/api/suppliers/${id}/exceptions`, body: { domain: f.domain || undefined, justification: f.justification } })) { setF({ domain: "", justification: "" }); setOpen(false); } }} className={primary}>{busy ? "Sending…" : "Ask"}</button><button disabled={busy} onClick={() => setOpen(false)} className={secondary}>Cancel</button></div>
    </div>
  );
}

export function DecideException({ id, exceptionId }: { id: string; exceptionId: string }) {
  const { run, error, busy } = useAction();
  const go = (decision: string) => run(decision, { url: `/api/suppliers/${id}/exceptions/${exceptionId}`, method: "PATCH", body: { decision } });
  return <div><div className="mt-2 flex gap-5"><button disabled={busy} onClick={() => go("APPROVE")} className={textButton}>Accept for 12 months</button><button disabled={busy} onClick={() => go("REJECT")} className={`${textButton} !text-red-700`}>Don&apos;t accept</button></div><Err>{error}</Err></div>;
}
