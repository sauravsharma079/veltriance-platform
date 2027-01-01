"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ACCEPT, FILE_HELP } from "@/lib/file-help";
import { day, money } from "@/lib/format";
import { howMuch, kindOf, progressOf, termsOf } from "@/lib/lines";
import { request } from "@/lib/request";
import { CouldntLoad } from "@/components/LoadProblem";

type Line = { id: string; description: string; partNumber: string | null; unit: string | null; itemType: string; pricingType: string; startDate: string | null; endDate: string | null; scope: string | null; ordered: number; unitPrice: number; received: number; invoiced: number; invoiceable: number };
type Data = { buyer: string; po: { id: string; poNumber: string; status: string; currency: string; totalAmount: string; paymentTerms: string | null; notes: string | null; expectedDelivery: string | null }; lines: Line[] };
const input = "text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white w-full";
const today = () => new Date().toISOString().slice(0, 10);

export default function SupplierPo() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<Data | null>(null); const [gone, setGone] = useState(false); const [broken, setBroken] = useState(false);
  const [date, setDate] = useState(""); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inv, setInv] = useState({ number: "", date: today(), due: "", tax: "0" }); const [qty, setQty] = useState<Record<string, string>>({}); const [price, setPrice] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null); const [fileKey, setFileKey] = useState(0); const [sending, setSending] = useState(false);
  const load = useCallback(async () => {
    const r = await request(`/api/supplier/po/${id}`);
    if (!r.ok) { if (r.status < 500) setGone(true); else setBroken(true); return; }
    const j: Data = await r.json(); setD(j);
    setQty(Object.fromEntries(j.lines.map(l => [l.id, l.invoiceable > 0 ? String(l.invoiceable) : ""])));
    setPrice(Object.fromEntries(j.lines.map(l => [l.id, String(l.unitPrice)])));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function ack() {
    const r = await request(`/api/supplier/po/${id}/acknowledge`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDelivery: date || null }) });
    const j = await r.json().catch(() => null);
    setMsg(r.ok ? { ok: true, text: "Thank you — confirmed." } : { ok: false, text: j?.error ?? "That didn't work" }); if (r.ok) load();
  }
  async function submit() {
    const lines = d!.lines.filter(l => Number(qty[l.id]) > 0).map(l => ({ poLineId: l.id, quantity: Number(qty[l.id]), unitPrice: Number(price[l.id]) }));
    if (!lines.length) { setMsg({ ok: false, text: "Enter a quantity on at least one line." }); return; }
    setSending(true);
    try {
    const r = await request("/api/supplier/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purchaseOrderId: id, invoiceNumber: inv.number, invoiceDate: inv.date, dueDate: inv.due || null, taxAmount: Number(inv.tax) || 0, lines }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { setMsg({ ok: false, text: j?.error ?? "That didn't work" }); return; }
    let fileNote = "";
    if (file) {
      const body = new FormData(); body.set("file", file);
      const up = await request(`/api/supplier/invoices/${j.id}/file`, { method: "POST", body }).catch(() => null);
      if (!up?.ok) fileNote = ` Your file didn't upload (${(await up?.json().catch(() => null))?.error ?? "connection problem"}). Add it from your list of invoices.`;
    }
    setMsg({ ok: !fileNote, text: (j.issues?.length ? `Invoice ${j.reference} received, but it's on hold: ${j.issues.join(" ")}` : `Invoice ${j.reference} received. ${j.status === "APPROVED" ? "It has been approved for payment." : "It's being checked and approved."}`) + fileNote });
    setInv({ number: "", date: today(), due: "", tax: "0" }); setFile(null); setFileKey(k => k + 1); load();
    } catch { setMsg({ ok: false, text: "Couldn't reach the server. Check your list of invoices before sending it again." }); } finally { setSending(false); }
  }

  if (gone) return <div className="p-8 text-sm text-gray-500">This order isn&apos;t available. <Link href="/supplier" className="underline">Back to your portal</Link></div>;
  if (!d && broken) return <div className="p-8"><CouldntLoad /></div>;
  if (!d) return <div className="p-8 text-sm text-gray-400">Loading…</div>;
  const work = kindOf(d.lines) === "services", left = d.lines.filter(l => l.received < l.ordered), onlyWork = kindOf(left.length ? left : d.lines) === "services", canBill = d.lines.some(l => l.invoiceable > 0);
  return (
    <div className="min-h-screen bg-canvas"><div className="max-w-3xl mx-auto px-5 py-8">
      <Link href="/supplier" className="text-xs text-gray-500 underline">← All orders</Link>
      <h1 className="text-2xl font-semibold text-gray-900 mt-2">{d.po.poNumber}</h1>
      <p className="text-sm text-gray-500">{d.buyer} · {d.po.currency} {Number(d.po.totalAmount).toLocaleString()}{d.po.paymentTerms ? ` · ${d.po.paymentTerms}` : ""}</p>
      {msg && <div className={`mt-4 text-sm px-4 py-3 rounded-lg border ${msg.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{msg.text}</div>}

      <div className="bg-white border border-gray-300 rounded-xl mt-5 divide-y divide-gray-100">
        {d.lines.map(l => <div key={l.id} className="px-4 py-3 text-sm flex justify-between gap-4"><span className="min-w-0 break-words text-gray-800">{l.description}{termsOf(l).map(t => <span key={t} className="mt-0.5 block whitespace-pre-line text-gray-500">{t}</span>)}</span><span className="text-gray-500 text-right shrink-0">{l.pricingType === "AMOUNT" ? `Fixed price, ${money(l.unitPrice, d.po.currency)}` : `${howMuch({ quantity: l.ordered, unit: l.unit })} × ${money(l.unitPrice, d.po.currency)}`}<span className="block">{progressOf({ ...l, quantity: l.ordered })}{l.invoiced > 0 && `, ${l.pricingType === "AMOUNT" ? `${Math.round(l.invoiced * 100)}%` : l.invoiced} billed`}</span></span></div>)}
      </div>

      {["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(d.po.status) && (
        <div className="bg-white border border-gray-300 rounded-xl p-5 mt-5">
          <p className="text-sm font-medium text-gray-900">{d.po.status === "SENT" ? "Confirm this order" : onlyWork ? "Finish date" : "Delivery date"}</p>
          <div className="flex gap-3 mt-3"><input type="date" className={input} min={today()} value={date} onChange={e => setDate(e.target.value)} /><button onClick={ack} className="text-sm px-4 py-2 rounded-lg bg-brand text-white shrink-0">{d.po.status === "SENT" ? "Confirm order" : "Update date"}</button></div>
          <p className="text-xs text-gray-400 mt-2">{d.po.expectedDelivery ? `Now expected ${day(new Date(d.po.expectedDelivery))}. ` : ""}{onlyWork ? "Tell us when the work will be finished, and we'll ask the buyer to confirm it then." : "Tell us when you'll deliver, and we'll ask the buyer to confirm it arrived then."}</p>
        </div>)}

      {canBill && (
        <div className="bg-white border border-gray-300 rounded-xl p-5 mt-5">
          <p className="text-sm font-medium text-gray-900 mb-1">Send an invoice</p>
          <p className="text-xs text-gray-500 mb-4">{work ? "You can invoice work the buyer has confirmed and that isn't billed yet." : kindOf(d.lines) === "both" ? "You can invoice what the buyer has received or confirmed as done, and that isn't billed yet." : "You can invoice what has been delivered and not yet billed. Invoices for goods not yet received are held until they arrive."}{d.lines.some(l => l.pricingType === "AMOUNT") && " For a fixed price, a quantity of 1 is all of it and 0.5 is half."}</p>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <input className={input} placeholder="Your invoice number" value={inv.number} onChange={e => setInv({ ...inv, number: e.target.value })} />
            <input className={input} placeholder="Tax amount" inputMode="decimal" value={inv.tax} onChange={e => setInv({ ...inv, tax: e.target.value })} />
            <label className="text-xs text-gray-500">Invoice date<input type="date" className={input} value={inv.date} onChange={e => setInv({ ...inv, date: e.target.value })} /></label>
            <label className="text-xs text-gray-500">Due date (optional)<input type="date" className={input} value={inv.due} onChange={e => setInv({ ...inv, due: e.target.value })} /></label>
          </div>
          <div className="space-y-2">{d.lines.map(l => (
            <div key={l.id} className="grid grid-cols-[1fr_90px_100px] gap-2 items-center text-sm"><span className="text-gray-700 truncate">{l.description}</span><input className={input} placeholder="Qty" inputMode="decimal" value={qty[l.id] ?? ""} onChange={e => setQty({ ...qty, [l.id]: e.target.value })} /><input className={input} placeholder="Unit price" inputMode="decimal" value={price[l.id] ?? ""} onChange={e => setPrice({ ...price, [l.id]: e.target.value })} /></div>))}</div>
          <label className="block text-xs text-gray-500 mt-4">Your invoice as a file ({FILE_HELP})<input key={fileKey} type="file" accept={ACCEPT} className={input} onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
          <button onClick={submit} disabled={!inv.number || sending} className="mt-4 text-sm px-4 py-2 rounded-lg bg-brand text-white disabled:opacity-50">{sending ? "Sending…" : "Submit invoice"}</button>
        </div>)}
    </div></div>
  );
}
