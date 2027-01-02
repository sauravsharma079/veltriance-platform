"use client";

import { useState } from "react";
import { Err, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

/** Approve or reject: a request, or a change to an order. */
/** `stepId` is the review being answered, so that with several open at once the answer can't land on another one. */
export function DecisionForm({ url, stepId }: { url: string; stepId?: string }) {
  const { run, error, setError, busy, sending } = useAction();
  const [comment, setComment] = useState("");
  function reject() {
    if (comment.trim().length < 3) { setError("Add a short reason so they know what to change."); document.getElementById("decision-comment")?.focus(); return; }
    run("reject", { url, body: { decision: "REJECT", comment: comment.trim(), stepId } });
  }
  return (
    <div className="mt-4">
      <label htmlFor="decision-comment" className="text-sm font-medium text-gray-900">Comment <span className="font-normal text-gray-500">(needed if you reject)</span></label>
      <textarea id="decision-comment" value={comment} onChange={e => setComment(e.target.value)} rows={2} maxLength={1000}
        className="mt-1.5 block w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button onClick={() => run("approve", { url, body: { decision: "APPROVE", comment: comment.trim() || undefined, stepId } })} disabled={busy}
          className="h-10 min-w-28 rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50">{sending === "approve" ? "Approving…" : "Approve"}</button>
        <button onClick={reject} disabled={busy}
          className="h-10 min-w-28 rounded-lg border border-gray-300 bg-white px-5 text-sm font-semibold text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 disabled:opacity-50">{sending === "reject" ? "Rejecting…" : "Reject"}</button>
      </div>
    </div>
  );
}

export function SubmitDraft({ requisitionId }: { requisitionId: string }) {
  const { run, error, busy, sending } = useAction();
  return (
    <div className="mt-4">
      {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
      <button onClick={() => run("submit", { url: `/api/requisitions/${requisitionId}/submit` })} disabled={busy}
        className="h-10 rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50">{sending ? "Submitting…" : "Submit for approval"}</button>
    </div>
  );
}

/** Out of approval and back to a draft, to be changed, sent again or cancelled. */
export function TakeBack({ requisitionId, approved }: { requisitionId: string; /** Someone has already approved it, and would be asked again. */ approved: boolean }) {
  const { run, error, busy, sending } = useAction();
  const [sure, setSure] = useState(false);
  return (
    <div className="mt-3">
      {sure && approved && <p className="mb-3 text-sm text-gray-900">It has already been approved by someone. They&apos;ll be asked again when it&apos;s submitted.</p>}
      <Err>{error}</Err>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} onClick={() => (approved && !sure ? setSure(true) : run("back", { url: `/api/requisitions/${requisitionId}/withdraw`, body: {} }))} className={secondary}>{sending ? "Taking it back…" : sure ? "Yes, take it back" : "Take it back"}</button>
        {sure && <button type="button" disabled={busy} onClick={() => setSure(false)} className={textButton}>Leave it</button>}
      </div>
    </div>
  );
}

export function CancelDraft({ requisitionId }: { requisitionId: string }) {
  const { run, error, busy } = useAction();
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" onClick={() => setSure(true)} className={`${textButton} !text-red-700`}>Cancel this request</button>;
  return (
    <div className="w-full">
      <p className="text-sm text-gray-900">Cancel it for good? It stays on record, and nothing is ordered.</p>
      <Err>{error}</Err>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button type="button" disabled={busy} onClick={() => run("cancel", { url: `/api/requisitions/${requisitionId}/withdraw`, body: { cancel: true } })} className="h-9 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{busy ? "Cancelling…" : "Cancel the request"}</button>
        <button type="button" disabled={busy} onClick={() => setSure(false)} className={textButton}>Keep it</button>
      </div>
    </div>
  );
}

/** The rules decide whether a request needs a contract. This changes it for one. */
export function ContractChoice({ requisitionId, needed, mayWaive }: { requisitionId: string; needed: boolean; mayWaive: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [reason, setReason] = useState("");
  const url = `/api/requisitions/${requisitionId}/contract`;
  if (!needed) return <div className="mt-2"><Err>{error}</Err><button type="button" disabled={busy} onClick={() => run("ask", { url, body: { required: true } })} className={textButton}>{busy ? "Saving…" : "Ask for a contract"}</button></div>;
  if (!mayWaive) return null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`mt-2 ${textButton}`}>Go ahead without one</button>;
  return (
    <form className="mt-3" onSubmit={e => { e.preventDefault(); if (reason.trim().length < 3) { setError("Say why it doesn't need one. It's kept on the request"); return; } run("waive", { url, body: { required: false, reason: reason.trim() } }).then(r => r && setOpen(false)); }}>
      <label className="text-sm text-gray-600">Why it doesn&apos;t need one<textarea autoFocus value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={500} className="mt-1 block w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand" /></label>
      <p className="mt-1 text-sm text-gray-500">An order that was only waiting for this goes out straight away. A contract already started stays under Contracts.</p>
      <Err>{error}</Err>
      <div className="mt-3 flex flex-wrap items-center gap-4"><button disabled={busy} className={secondary}>{busy ? "Saving…" : "Go ahead without a contract"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={textButton}>Cancel</button></div>
    </form>
  );
}
