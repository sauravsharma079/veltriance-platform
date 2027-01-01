"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Err, secondary } from "@/components/FormParts";
import { Gone, Note, Shell, Waiting } from "@/components/PublicPage";
import { Questions, type Asked } from "@/components/risk/Questions";
import { day } from "@/lib/format";
import { request } from "@/lib/request";
import type { Answers } from "@/lib/tprm/score";

type Data = { organization: string; supplier: string; due: string | null; note: string | null; sent: string | null; answers: Answers; questions: Asked[]; proof: { type: string; label: string; files: string[] }[] };

/** The page a supplier answers on, opened from the link in their email. */
export function PublicAnswers({ token }: { token: string }) {
  const url = `/api/public/assessment/${encodeURIComponent(token)}`, [d, setD] = useState<Data | null>(null), [state, setState] = useState<"loading" | "gone" | "broken">("loading");
  async function load() {
    try { const res = await request(url); if (res.status === 404) return setState("gone"); if (!res.ok) return setState("broken"); setD(await res.json()); } catch { setState("broken"); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- loads once for this link
  useEffect(() => { load(); }, [url]);
  if (state === "gone") return <Gone what="this" />;
  if (!d) return <Waiting broken={state === "broken"} />;
  async function post(action: "save" | "submit", answers: Answers) {
    try {
      const res = await request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, answers }) }), r = await res.json().catch(() => null);
      if (!res.ok) return (r?.error as string) ?? "That didn't save. Please try again.";
      if (action === "submit") { await load(); window.scrollTo(0, 0); }
      return null;
    } catch { return "We couldn't reach the server. Your answers are still on this page, and are tried again with your next change."; }
  }
  if (d.sent) return <Shell><h1 className="text-2xl font-semibold text-gray-900">Thank you, your answers have been sent</h1><p className="mt-2 max-w-[60ch] text-sm text-gray-600">{d.organization} has them now. If they have a question or need something put right, they&apos;ll email you. You can close this page.</p></Shell>;
  return (
    <Shell>
      <p className="text-sm text-gray-600">{d.organization}</p>
      <h1 className="mt-1 break-words text-2xl font-semibold text-gray-900">A few questions for {d.supplier}</h1>
      <p className="mt-2 max-w-[62ch] text-sm text-gray-600">{d.questions.length} short questions about how you look after security, people and your business. An honest no is fine: it helps {d.organization} work out what to agree with you. Your answers save as you go, so you can stop and come back with the same link.{d.due && ` Please finish by ${day(new Date(d.due))}.`}</p>
      {d.note && <Note tone="hold"><strong className="font-medium">{d.organization} asks you to look again:</strong> {d.note}</Note>}
      <div className="mt-6"><Questions asked={d.questions} start={d.answers} save={a => post("save", a)} submit={a => post("submit", a)} submitLabel={`Send to ${d.organization}`}>
        <section className="rounded-xl border border-gray-200 bg-white px-5 py-4 sm:px-6"><h2 className="text-base font-semibold text-gray-900">Documents</h2><p className="mt-0.5 text-sm text-gray-600">Optional. Add anything that backs up your answers, as a PDF, JPG or PNG up to 4 MB.</p><ul className="mt-2 divide-y divide-gray-100">{d.proof.map(p => <Proof key={p.type} url={`${url}/documents`} {...p} />)}</ul></section>
      </Questions></div>
    </Shell>
  );
}

function Proof({ url, type, label, files: had }: { url: string; type: string; label: string; files: string[] }) {
  const pick = useRef<HTMLInputElement>(null), [files, setFiles] = useState(had), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  async function send(f: File | undefined) {
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return setError("That file is over 4 MB. Please send a smaller one.");
    setBusy(true); setError(null);
    try { const body = new FormData(); body.append("file", f); body.append("type", type); const res = await request(url, { method: "POST", body }), r = await res.json().catch(() => null); if (res.ok) setFiles(x => [f.name, ...x]); else setError((r?.error as string) ?? "That didn't upload. Please try again."); }
    catch { setError("We couldn't reach the server. Please try again."); } finally { setBusy(false); if (pick.current) pick.current.value = ""; }
  }
  return <li className="py-3.5 text-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="font-medium text-gray-900">{label}</p>{files.map((f, i) => <p key={`${f}${i}`} className="flex items-center gap-1.5 break-all text-gray-600"><Check aria-hidden="true" className="size-3.5 shrink-0 text-good" />{f}</p>)}</div><input ref={pick} type="file" tabIndex={-1} aria-label={label} accept="application/pdf,image/jpeg,image/png" className="sr-only" onChange={e => send(e.target.files?.[0])} /><button type="button" disabled={busy} onClick={() => pick.current?.click()} className={secondary}>{busy ? "Uploading…" : files.length ? "Add another" : "Add a file"}</button></div><Err>{error}</Err></li>;
}
