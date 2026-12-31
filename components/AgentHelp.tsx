"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { TextChanges } from "@/components/TextChanges";
import { useAction } from "@/components/useAction";
import type { Described } from "@/lib/agents/describe";

type Run = { status: string; summary?: string | null; error?: string | null };

/** Asks an agent to work on this record. `auto` starts it once, for someone who asked for that on the page before. */
export function AskAgent({ agent, input, label, working, ask, auto, plain }: { agent: string; input: Record<string, string>; label: string; working: string; /** Lets them say what they want, with this as the question. */ ask?: string; auto?: boolean; plain?: boolean }) {
  const { run, error, setError, busy, sending } = useAction(), path = usePathname();
  const [open, setOpen] = useState(false), [want, setWant] = useState(""), [said, setSaid] = useState<string | null>(null);
  const started = useRef(false);
  async function go(instruction?: string) {
    setSaid(null);
    const r = await run("agent", { url: `/api/agents/${agent}/run`, body: { input: { ...input, ...(instruction && { instruction }) } } });
    const done = r?.run as Run | undefined;
    if (!done) return;
    setOpen(false); setWant("");
    if (done.status === "FAILED") setError("The assistant couldn't finish this. Please try again in a few minutes.");
    else setSaid(done.status === "WAITING_HUMAN" ? "Done. Its suggestion is waiting for you on this page." : done.summary || "Done.");
  }
  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    window.history.replaceState(null, "", path); // so reloading the page doesn't start it again
    void go();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, [auto]);
  const running = sending === "agent";
  return (
    <div className={open ? "w-full" : ""}>
      {running ? <p role="status" className="text-sm text-gray-600">{working} This can take a minute or two.</p> : !open ? (
        <button disabled={busy} onClick={() => (ask ? setOpen(true) : go())} className={plain ? textButton : secondary}>{label}</button>
      ) : (
        <form className="rounded-xl border border-brand/25 bg-white p-5" onSubmit={e => { e.preventDefault(); go(want.trim() || undefined); }}>
          <Field label={ask!}><textarea autoFocus rows={3} maxLength={1000} value={want} onChange={e => setWant(e.target.value)} className={field} /></Field>
          <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{label}</button><button type="button" onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
        </form>
      )}
      {said && !running && <p role="status" className="mt-2 text-sm text-gray-600">{said}</p>}
      {!running && <Err>{error}</Err>}
    </div>
  );
}

/** Something an agent has ready and a person decides on, here on the record it's about. */
export function AgentProposal({ id, by, says, before }: { id: string; by: string; says: Pick<Described, "title" | "body" | "note" | "long" | "approve" | "reject">; /** The text it would replace. */ before?: string }) {
  const { run, error, setError, busy, sending } = useAction();
  const [show, setShow] = useState<"changes" | "all" | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    const r = await run(decision, { url: `/api/agents/actions/${id}`, body: { decision } });
    const a = r?.action as { status?: string; error?: string | null } | undefined;
    if (a?.status === "FAILED") setError(a.error ?? "It couldn't be done.");
  };
  return (
    <section className="rounded-xl border border-brand/25 bg-white p-5">
      <p className="text-xs text-gray-500">Suggested by the {by}</p>
      <h2 className="mt-1 break-words text-base font-semibold text-gray-900">{says.title}</h2>
      {says.body && <p className="mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{says.body}</p>}
      {says.note && <p className="mt-2 max-w-[68ch] text-sm text-gray-500">{says.note}</p>}
      {says.long && (
        <>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            {before?.trim() && <button aria-expanded={show === "changes"} onClick={() => setShow(show === "changes" ? null : "changes")} className={textButton}>{show === "changes" ? "Hide what changes" : "See what changes"}</button>}
            <button aria-expanded={show === "all"} onClick={() => setShow(show === "all" ? null : "all")} className={textButton}>{show === "all" ? "Hide the full text" : "Read the full text"}</button>
          </div>
          {show && <div tabIndex={0} role="region" aria-label={show === "changes" ? "What changes" : "Full text"} className="mt-3 max-h-[28rem] overflow-y-auto rounded-lg border border-gray-200 bg-white p-4">{show === "changes" ? <TextChanges before={before ?? ""} after={says.long} /> : <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">{says.long}</p>}</div>}
        </>
      )}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} onClick={() => decide("approve")} className={primary}>{sending === "approve" ? "Working…" : says.approve}</button>
        <button disabled={busy} onClick={() => decide("reject")} className={secondary}>{says.reject}</button>
      </div>
    </section>
  );
}
