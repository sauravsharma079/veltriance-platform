"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Decline, Field, Gone, Note, Shell, Waiting, field, primary, secondary } from "@/components/PublicPage";
import { When } from "@/components/When";
import { money } from "@/lib/format";
import { request } from "@/lib/request";

type Data = {
  organization: string;
  contract: { title: string; contractNumber: string; type: string; status: string; value: string | null; currency: string; endDate: string | null; publishedAt: string | null };
  you: { name: string; party: string; status: string; signedAt: string | null };
  version: number; body: string;
  comments: { id: string; authorType: string; authorName: string; body: string; createdAt: string }[];
  canSign: boolean; canNegotiate: boolean; canComment: boolean; holdReason: string | null;
};

export default function SignPage() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<Data | null>(null), [gone, setGone] = useState(false), [broken, setBroken] = useState(false), [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [typedName, setTypedName] = useState(""), [agree, setAgree] = useState(false), [comment, setComment] = useState("");
  const [edit, setEdit] = useState(false), [counter, setCounter] = useState(""), [note, setNote] = useState("");

  const load = useCallback(async () => {
    const res = await request(`/api/public/contracts/${token}`);
    if (!res.ok) { if (res.status < 500) setGone(true); else setBroken(true); return; }
    setD(await res.json());
  }, [token]);
  useEffect(() => { load(); }, [load]);

  async function post(payload: object, okText: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await request(`/api/public/contracts/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const r = await res.json().catch(() => null);
      if (!res.ok) { setMsg({ ok: false, text: r?.error ?? "That didn't go through. Please try again." }); return false; }
      setMsg({ ok: true, text: okText }); await load(); return true;
    } catch { setMsg({ ok: false, text: "Couldn't reach the server. Check your connection and try again." }); return false; }
    finally { setBusy(false); }
  }

  if (gone) return <Gone what="the agreement" />;
  if (!d) return <Waiting broken={broken} />;
  const { contract: c, you } = d, over = c.status === "TERMINATED" || c.status === "EXPIRED";

  return (
    <Shell>
      <p className="text-sm text-gray-600">{d.organization}</p>
      <h1 className="mt-1 break-words text-2xl font-semibold text-gray-900">{c.title}</h1>
      <p className="mt-1 text-sm text-gray-500">{[c.contractNumber, `version ${d.version}`, c.value != null && money(Number(c.value), c.currency)].filter(Boolean).join(", ")}. This link is for {you.name}.</p>

      {msg && <Note tone={msg.ok ? "good" : "bad"} live>{msg.text}</Note>}
      {over && <Note tone="note">This agreement is no longer in force.</Note>}
      {you.status === "SIGNED" && !over && <Note tone="good">You signed this on {you.signedAt && <When at={you.signedAt} />}. {c.status === "ACTIVE" ? "Everyone has signed, and it's in force." : "We'll email you once everyone has signed."}</Note>}
      {d.holdReason && you.status !== "SIGNED" && <Note tone="hold">{d.holdReason}</Note>}
      {d.canNegotiate && <Note tone="note">{d.organization} would like you to read this draft. You can write a comment or suggest changes to the text. There&apos;s nothing to sign yet.</Note>}

      {edit ? (
        <form className="mt-6 rounded-xl border border-brand/25 bg-white p-5" onSubmit={async e => { e.preventDefault(); if (await post({ action: "counter", body: counter, ...(note.trim() && { note: note.trim() }) }, `Your changes were sent to ${d.organization}.`)) { setEdit(false); setNote(""); } }}>
          <Field label="Change the text as you'd like it"><textarea autoFocus value={counter} onChange={e => setCounter(e.target.value)} rows={24} className={`${field} leading-relaxed`} /></Field>
          <div className="mt-4"><Field label="What did you change, and why? (optional)"><textarea rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} className={field} /></Field></div>
          <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy || counter.trim() === d.body.trim() || !counter.trim()} className={primary}>{busy ? "Sending…" : "Send my changes"}</button><button type="button" disabled={busy} onClick={() => setEdit(false)} className={secondary}>Cancel</button></div>
        </form>
      ) : <div className="mt-6 whitespace-pre-wrap break-words rounded-xl border border-gray-200 bg-white px-5 py-6 text-sm leading-relaxed text-gray-900 sm:px-8 print:border-0 print:p-0">{d.body || "This draft has no text yet."}</div>}
      <div className="mt-4 flex flex-wrap gap-2.5 print:hidden">
        {d.canNegotiate && !edit && <button onClick={() => { setCounter(d.body); setEdit(true); }} className={secondary}>Suggest changes</button>}
        {!edit && <button onClick={() => window.print()} className={secondary}>Print or save as PDF</button>}
      </div>

      {(d.comments.length > 0 || d.canComment) && (
        <section className="mt-10 print:hidden">
          <h2 className="text-base font-semibold text-gray-900">Comments</h2>
          {d.comments.length > 0 && <ol className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{d.comments.map(m => <li key={m.id} className="py-3.5"><p className="text-sm"><span className="font-medium text-gray-900">{m.authorName}</span> <span className="text-gray-500"><When at={m.createdAt} /></span></p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700">{m.body}</p></li>)}</ol>}
          {d.canComment && (
            <form className="mt-4" onSubmit={async e => { e.preventDefault(); if (comment.trim() && await post({ action: "comment", body: comment.trim() }, "Your comment was sent.")) setComment(""); }}>
              <Field label="Write a comment"><textarea rows={3} maxLength={5000} value={comment} onChange={e => setComment(e.target.value)} className={field} /></Field>
              <button disabled={busy || !comment.trim()} className={`mt-3 ${secondary}`}>Send comment</button>
            </form>
          )}
        </section>
      )}

      {d.canSign && (
        <form className="mt-10 rounded-xl border border-brand/25 bg-white p-6 print:hidden" onSubmit={e => { e.preventDefault(); post({ action: "sign", typedName: typedName.trim(), agree: true }, "Thank you. Your signature is recorded."); }}>
          <h2 className="text-base font-semibold text-gray-900">Sign this agreement</h2>
          <div className="mt-4 max-w-sm"><Field label="Type your full name"><input autoComplete="name" value={typedName} maxLength={120} onChange={e => setTypedName(e.target.value)} className={field} /></Field></div>
          <label className="mt-4 flex items-start gap-2.5 text-sm text-gray-900"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand" />I&apos;ve read this agreement and agree to be bound by it.</label>
          <p className="mt-3 max-w-[62ch] text-sm text-gray-600">Your typed name is your electronic signature. We record the time, your network address, your browser and a fingerprint of this exact text.</p>
          <div className="mt-5 flex flex-wrap items-start gap-2.5">
            <button disabled={busy || typedName.trim().length < 2 || !agree} className={primary}>{busy ? "Signing…" : "Sign"}</button>
            <Decline needed busy={busy} label="Decline to sign" title="Decline to sign?" note="The agreement goes back to be discussed again, and any signatures already given no longer count." question="Why? The other side can read this." onSend={reason => post({ action: "decline", reason }, "You declined to sign. The agreement has gone back to be discussed.")} />
          </div>
        </form>
      )}
    </Shell>
  );
}
