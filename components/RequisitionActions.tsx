"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Posts to an action endpoint, then refreshes the page behind it. Failures are always shown. */
function useAction() {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(name: string, url: string, body?: object) {
    setSending(name); setError(null);
    try {
      const res = await fetch(url, { method: "POST", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      if (!res.ok) { const e = (await res.json().catch(() => null))?.error; setError(typeof e === "string" ? e : "That didn't go through. Please try again."); return; }
      startTransition(() => router.refresh());
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    finally { setSending(null); }
  }
  return { run, error, setError, busy: sending !== null || refreshing, sending };
}

export function DecisionForm({ requisitionId }: { requisitionId: string }) {
  const { run, error, setError, busy, sending } = useAction();
  const [comment, setComment] = useState("");
  const url = `/api/requisitions/${requisitionId}/approve`;
  function reject() {
    if (comment.trim().length < 3) { setError("Add a short reason so the requester knows what to change."); document.getElementById("decision-comment")?.focus(); return; }
    run("reject", url, { decision: "REJECT", comment: comment.trim() });
  }
  return (
    <div className="mt-4">
      <label htmlFor="decision-comment" className="text-sm font-medium text-gray-900">Comment <span className="font-normal text-gray-500">(needed if you reject)</span></label>
      <textarea id="decision-comment" value={comment} onChange={e => setComment(e.target.value)} rows={2} maxLength={1000}
        className="mt-1.5 block w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button onClick={() => run("approve", url, { decision: "APPROVE", comment: comment.trim() || undefined })} disabled={busy}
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
      <button onClick={() => run("submit", `/api/requisitions/${requisitionId}/submit`)} disabled={busy}
        className="h-10 rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50">{sending ? "Submitting…" : "Submit for approval"}</button>
    </div>
  );
}
