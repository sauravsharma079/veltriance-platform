"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { money } from "@/lib/format";
import { request } from "@/lib/request";
import { CouldntLoad } from "@/components/LoadProblem";

type Data = { organization: string; number: string; title: string; category: string | null; currency: string; total: number; status: string; newSupplier: string | null; lines: { description: string; unit: string | null; quantity: number; unitPrice: number }[] };

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-canvas"><div className="max-w-xl mx-auto px-5 py-10">{children}<p className="mt-10 text-xs text-gray-400">Secured by Ocriwa</p></div></div>;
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
    setMsg({ ok: true, text: j.first ? `Submitted. ${j.requireSourcing ? "Suppliers are asked to quote first" : "The supplier is approved first"}, and then ${j.autoApproved ? "it's ordered" : "it goes to your approvers"}.` : j.autoApproved ? "Submitted and approved. The order is being placed." : "Submitted. Your approvers have been told." }); load();
  }
  if (gone) return <Shell><h1 className="text-2xl font-semibold text-gray-900">This link isn&apos;t valid any more</h1><p className="text-sm text-gray-500 mt-2">It may have expired (links last 3 days). Your request is saved as a draft in the app.</p></Shell>;
  if (!d && broken) return <Shell><CouldntLoad /></Shell>;
  if (!d) return <Shell><p className="text-sm text-gray-400">Loading…</p></Shell>;
  return (
    <Shell>
      <p className="text-xs text-gray-400">{d.organization}</p>
      <h1 className="text-2xl font-semibold text-gray-900">Confirm {d.number}</h1>
      <p className="text-sm text-gray-500 mt-1">{d.title}{d.category ? `, ${d.category}` : ""}</p>
      <div className="bg-white border border-gray-300 rounded-xl divide-y divide-gray-100 mt-5">{d.lines.map((l, i) => <div key={i} className="px-4 py-3 flex justify-between text-sm gap-4"><span className="text-gray-800">{l.description}</span><span className="text-gray-500 shrink-0">{l.quantity}{l.unit ? ` ${l.unit}` : ""}{l.unitPrice > 0 ? ` × ${money(l.unitPrice, d.currency)}` : ", price to be confirmed"}</span></div>)}<div className="px-4 py-3 flex justify-between text-sm font-medium"><span>Total</span><span>{money(d.total, d.currency)}</span></div></div>
      {d.newSupplier && d.status === "DRAFT" && <p className="mt-4 text-sm text-gray-600">{d.newSupplier} is new, so setting them up as a supplier starts when you submit. The order goes to them once they&apos;re approved.</p>}
      {msg && <div className={`mt-4 text-sm px-4 py-3 rounded-lg border ${msg.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{msg.text}</div>}
      {d.status === "DRAFT" ? <button disabled={busy} onClick={submit} className="mt-5 w-full text-sm px-5 py-3 rounded-lg bg-brand font-semibold text-white hover:bg-brand-hover disabled:opacity-50">{busy ? "Submitting…" : "Submit for approval"}</button> : !msg && <p className="mt-4 text-sm text-gray-500">This request has already been submitted.</p>}
    </Shell>
  );
}
