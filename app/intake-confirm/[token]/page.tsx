"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { request } from "@/lib/request";
import { CouldntLoad } from "@/components/LoadProblem";

type Data = { organization: string; number: string; title: string; category: string | null; currency: string; total: number; status: string; lines: { description: string; unit: string | null; quantity: number; unitPrice: number }[] };

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-canvas"><div className="max-w-xl mx-auto px-5 py-10">{children}<p className="mt-10 text-xs text-gray-400">Secured by Veltriance</p></div></div>;
}

export default function IntakeConfirm() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<Data | null>(null); const [gone, setGone] = useState(false); const [broken, setBroken] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { const r = await request(`/api/public/intake/${token}`); if (!r.ok) { if (r.status < 500) setGone(true); else setBroken(true); return; } setD(await r.json()); }, [token]);
  useEffect(() => { load(); }, [load]);
  async function submit() {
    setBusy(true);
    const r = await request(`/api/public/intake/${token}`, { method: "POST" }); const j = await r.json().catch(() => null); setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: j?.error ?? "That didn't work" }); return; }
    setMsg({ ok: true, text: j.autoApproved ? "Submitted and approved automatically — your order is being placed." : j.requireSourcing ? "Submitted. It will go out for competitive quotes." : "Submitted — your approvers have been notified." }); load();
  }
  if (gone) return <Shell><h1 className="text-lg font-semibold text-gray-900">This link isn&apos;t valid any more</h1><p className="text-sm text-gray-500 mt-2">It may have expired (links last 3 days). Your request is saved as a draft in the app.</p></Shell>;
  if (!d && broken) return <Shell><CouldntLoad /></Shell>;
  if (!d) return <Shell><p className="text-sm text-gray-400">Loading…</p></Shell>;
  return (
    <Shell>
      <p className="text-xs text-gray-400">{d.organization}</p>
      <h1 className="text-xl font-semibold text-gray-900">Confirm {d.number}</h1>
      <p className="text-sm text-gray-500 mt-1">{d.title}{d.category ? ` · ${d.category}` : ""}</p>
      <div className="bg-white border border-gray-300 rounded-xl divide-y divide-gray-100 mt-5">{d.lines.map((l, i) => <div key={i} className="px-4 py-3 flex justify-between text-sm gap-4"><span className="text-gray-800">{l.description}</span><span className="text-gray-500 shrink-0">{l.quantity}{l.unit ? ` ${l.unit}` : ""} × {l.unitPrice.toLocaleString()}</span></div>)}<div className="px-4 py-3 flex justify-between text-sm font-medium"><span>Total</span><span>{d.currency} {d.total.toLocaleString()}</span></div></div>
      {msg && <div className={`mt-4 text-sm px-4 py-3 rounded-lg border ${msg.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{msg.text}</div>}
      {d.status === "DRAFT" ? <button disabled={busy} onClick={submit} className="mt-5 w-full text-sm px-5 py-3 rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50">{busy ? "Submitting…" : "Submit for approval"}</button> : !msg && <p className="mt-4 text-sm text-gray-500">This request has already been submitted.</p>}
    </Shell>
  );
}
