"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Err, Field, field, primary, secondary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { money } from "@/lib/format";
import { howMuch } from "@/lib/lines";
import { SitePick } from "@/components/SitePick";
import { orderDetails, suggestSite, withSite, type Contactable, type SiteChoice } from "@/lib/supplier-sites";

export type SupplierOption = Contactable & { id: string; name: string; ready: boolean };
type Draft = { id: string; supplierId: string | null; siteId: string | null; supplierEmail: string | null; paymentTerms: string | null; deliveryAddress: string | null; notes: string | null; expectedDelivery: string | null; cxmlEndpoint: string | null; routingMethod: string };

/** Everything needed to get a draft out of the door. What's typed is always saved before it's sent. */
export function SendOrder({ po, suppliers, choices, fixedSupplier }: { po: Draft; suppliers: SupplierOption[]; choices: Record<string, SiteChoice>; /** The approvers agreed to this supplier in particular. */ fixedSupplier?: boolean }) {
  const { run, error, busy, sending } = useAction();
  const [supplierId, setSupplierId] = useState(po.supplierId ?? "");
  const [f, setF] = useState({ email: po.supplierEmail ?? suppliers.find(s => s.id === po.supplierId)?.contactEmail ?? "", terms: po.paymentTerms ?? "", address: po.deliveryAddress ?? "", date: po.expectedDelivery ?? "", notes: po.notes ?? "", endpoint: po.cxmlEndpoint ?? "" });
  const [method, setMethod] = useState(po.routingMethod);
  const [saved, setSaved] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setSaved(false); setF({ ...f, [k]: e.target.value }); };
  const chosen = suppliers.find(s => s.id === supplierId), choice = choices[supplierId], [siteId, setSiteId] = useState(po.siteId ?? "");
  const site = choice?.sites.find(s => s.id === siteId), pick = !!choice && (choice.sites.length > 1 || (!!siteId && !site));

  function choose(id: string) {
    setSupplierId(id); take(id, choices[id] ? suggestSite(choices[id].sites, { deliverTo: f.address, past: choices[id].past })?.site.id ?? "" : "");
  }
  /** Where the order goes and on what terms follow from the supplier and, if they have several, the site. */
  function take(supplier: string, to: string) {
    const s = suppliers.find(x => x.id === supplier); setSaved(false); setSiteId(to);
    if (!s) return;
    const d = orderDetails(s, choices[supplier]?.sites.find(x => x.id === to) as Contactable | undefined);
    setF({ ...f, email: d.supplierEmail ?? "", terms: d.paymentTerms ?? f.terms, endpoint: d.cxmlEndpoint ?? "" }); setMethod(d.routingMethod);
  }
  const save = { url: `/api/purchase-orders/${po.id}`, method: "PATCH", body: { ...(supplierId && { supplierId }), ...(site && { siteId }), supplierEmail: f.email.trim() || null, paymentTerms: f.terms.trim() || null, deliveryAddress: f.address.trim() || null, notes: f.notes.trim() || null, expectedDelivery: f.date || null, cxmlEndpoint: f.endpoint.trim() || null } };
  const missing = !supplierId ? "Choose a supplier to send this order." : pick && !site ? `Choose which ${chosen?.name ?? "supplier"} site this goes to.` : method === "EMAIL" && !f.email.trim() ? "Add the supplier's email address to send it." : method === "CXML" && !f.endpoint.trim() ? "Add the supplier's cXML address to send it." : chosen && !chosen.ready ? `${chosen.name} hasn't finished onboarding, so the order can be saved but not sent yet.` : null;

  return (
    <div className="mt-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Supplier"><select value={supplierId} disabled={fixedSupplier} onChange={e => choose(e.target.value)} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}{s.ready ? "" : " (onboarding)"}</option>)}</select></Field>
        {pick && <SitePick choice={choice} value={siteId} onChange={id => take(supplierId, id)} deliverTo={f.address} follow={false} />}
        <Field label="How to send it"><select value={method} onChange={e => setMethod(e.target.value)} className={field}><option value="EMAIL">Email</option><option value="CXML">cXML, straight to their system</option><option value="MANUAL">I&apos;ve already sent it myself</option></select></Field>
        {method === "EMAIL" && <Field label="Supplier's email" wide><input type="email" value={f.email} onChange={set("email")} className={field} /></Field>}
        {method === "CXML" && <Field label="Supplier's cXML address" wide><input type="url" value={f.endpoint} onChange={set("endpoint")} placeholder="https://" className={field} /></Field>}
        <Field label="Payment terms"><input value={f.terms} onChange={set("terms")} className={field} /></Field>
        <Field label="Needed by"><input type="date" value={f.date} onChange={set("date")} className={field} /></Field>
        <Field label="Deliver to" wide><input value={f.address} onChange={set("address")} className={field} /></Field>
        <Field label="Note to the supplier" wide><textarea rows={2} value={f.notes} onChange={set("notes")} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      {missing && <p className="mt-4 text-sm text-gray-600">{missing}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <button disabled={busy || !!missing} onClick={() => run("send", save, { url: `/api/purchase-orders/${po.id}/send`, body: { method, ...(method === "EMAIL" && { supplierEmail: f.email.trim() }) } })} className={primary}>{sending === "send" ? "Sending…" : method === "MANUAL" ? "Mark as sent" : chosen ? `Send to ${withSite(chosen.name, pick ? site : null)}` : "Send order"}</button>
        <button disabled={busy} onClick={async () => setSaved(!!(await run("save", save)))} className={secondary}>{sending === "save" ? "Saving…" : "Save for later"}</button>
        {saved && !error && <span role="status" className="text-sm text-good">Saved</span>}
      </div>
    </div>
  );
}

/** For items the request left without a price. What they come to is agreed by someone else before anything is sent. */
export function PriceOrder({ po, lines, asks }: { po: { id: string; currency: string; priced: number }; lines: { id: string; description: string; howMuch: string; quantity: number; fixed: boolean }[]; /** Saving also asks someone to agree. */ asks: boolean }) {
  const { run, error, busy } = useAction();
  const [p, setP] = useState<Record<string, string>>({}), [note, setNote] = useState("");
  const filled = lines.filter(l => Number(p[l.id]) > 0), total = po.priced + filled.reduce((n, l) => n + Math.round(l.quantity * Number(p[l.id]) * 100) / 100, 0);
  return (
    <form className="mt-4" onSubmit={async e => { e.preventDefault(); const r = await run("price", { url: `/api/purchase-orders/${po.id}/prices`, body: { prices: filled.map(l => ({ id: l.id, unitPrice: Number(p[l.id]) })) } }); if (typeof r?.note === "string") setNote(r.note); }}>
      <ul className="space-y-4">
        {lines.map(l => (
          <li key={l.id} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <p className="min-w-0 self-center break-words text-sm font-medium text-gray-900">{l.description}<span className="block font-normal text-gray-500">{l.howMuch}</span></p>
            <Field label={l.fixed ? "Total price" : "Price each"}><input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`${l.fixed ? "Total price" : "Price each"} for ${l.description}`} value={p[l.id] ?? ""} onChange={e => setP({ ...p, [l.id]: e.target.value })} className={field} /></Field>
          </li>
        ))}
      </ul>
      {filled.length > 0 && <p className="mt-4 text-sm text-gray-900">The order comes to <strong className="font-semibold">{money(total, po.currency)}</strong> before tax.</p>}
      <Err>{error ?? note}</Err>
      <button disabled={busy || filled.length === 0} className={`mt-4 ${primary}`}>{busy ? "Saving…" : asks ? "Save and ask for approval" : "Save"}</button>
    </form>
  );
}

type RLine = { id: string; description: string; unit: string | null; remaining: number; service: boolean; fixed: boolean };

/** Records a delivery, or work that's done. The usual case, all of it, is one click. */
export function ReceiveGoods({ poId, lines, started }: { poId: string; lines: RLine[]; started: boolean }) {
  const { run, error, busy: working, sending } = useAction(), router = useRouter(), [leaving, setLeaving] = useState(false), busy = working || leaving;
  const [detail, setDetail] = useState(false);
  const [v, setV] = useState<Record<string, { ok: string; bad: string; why: string }>>({});
  const [note, setNote] = useState("");
  const at = (id: string) => v[id] ?? { ok: "", bad: "", why: "" };
  const set = (id: string, k: "ok" | "bad" | "why", x: string) => setV({ ...v, [id]: { ...at(id), [k]: x } });
  const url = `/api/purchase-orders/${poId}/receipts`;
  const done = () => { setV({}); setNote(""); setDetail(false); };
  async function record(name: string, body: object) {
    const r = await run(name, { url, body }), g = r?.receipt as { id: string } | undefined;
    // Straight to the receipt, so its number is the first thing they see.
    if (g) { setLeaving(true); router.push(`/inventory/${g.id}`); }
  }
  const some = lines.some(l => Number(at(l.id).ok) > 0 || Number(at(l.id).bad) > 0);
  const work = lines.every(l => l.service);
  // A fixed price is one whole job, so how much of it is done is a percentage.
  const part = (l: RLine, x: string) => (l.fixed ? Math.round(Number(x)) / 100 : Number(x)) || 0, left = (l: RLine) => (l.fixed ? Math.round(l.remaining * 100) : l.remaining);

  return (
    <div className="mt-1">
      <p className="text-sm text-gray-600">{work ? "Only work you've accepted can be invoiced, so nothing unfinished gets paid for." : "Only what you accept can be invoiced, so nothing missing or damaged gets paid for."} {detail ? "Enter what came. If something was wrong with it, put it under " + (work ? "not accepted" : "rejected") + "." : started ? `Choose "Fully received" if the rest has now ${work ? "been done" : "come"}.` : `Choose "Partially received" if anything is ${work ? "unfinished or not right" : "missing or damaged"}.`}</p>
      {detail && (
        <ul className="mt-4 space-y-5">
          {lines.map(l => (
            <li key={l.id}>
              <p className="text-sm font-medium text-gray-900">{l.description} <span className="font-normal text-gray-500">{l.fixed ? `${left(l)}%` : howMuch({ quantity: l.remaining, unit: l.unit })} {l.service ? "still to do" : "still to come"}</span></p>
              <div className="mt-1 grid grid-cols-2 gap-3 sm:max-w-md">
                <Field label={`${l.service ? "Done" : "Accepted"}${l.fixed ? " (%)" : ""}`}><input type="number" inputMode="decimal" min="0" max={left(l)} step={l.fixed ? "1" : "0.01"} value={at(l.id).ok} onChange={e => set(l.id, "ok", e.target.value)} className={field} /></Field>
                <Field label={`${l.service ? "Not accepted" : "Rejected"}${l.fixed ? " (%)" : ""}`}><input type="number" inputMode="decimal" min="0" step={l.fixed ? "1" : "0.01"} value={at(l.id).bad} onChange={e => set(l.id, "bad", e.target.value)} className={field} /></Field>
                {Number(at(l.id).bad) > 0 && <div className="col-span-2"><Field label="What was wrong?"><input value={at(l.id).why} onChange={e => set(l.id, "why", e.target.value)} className={field} /></Field></div>}
              </div>
            </li>
          ))}
          {!work && <li className="sm:max-w-md"><Field label="Supplier's delivery note number (optional)"><input value={note} onChange={e => setNote(e.target.value)} className={field} /></Field></li>}
        </ul>
      )}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        {detail ? <>
          <button disabled={busy || !some} onClick={() => record("part", { deliveryNote: note.trim() || undefined, lines: lines.map(l => ({ poLineId: l.id, accepted: part(l, at(l.id).ok), rejected: part(l, at(l.id).bad), reason: at(l.id).why.trim() || undefined })).filter(l => l.accepted > 0 || l.rejected > 0) })} className={primary}>{sending || leaving ? "Recording…" : "Create receipt"}</button>
          <button disabled={busy} onClick={done} className={secondary}>Cancel</button>
        </> : <>
          <button disabled={busy} onClick={() => record("all", { lines: lines.map(l => ({ poLineId: l.id, accepted: l.remaining })) })} className={primary}>{sending || leaving ? "Recording…" : "Fully received"}</button>
          <button disabled={busy} onClick={() => setDetail(true)} className={secondary}>Partially received</button>
        </>}
      </div>
    </div>
  );
}

type CLine = { id: string; description: string; unit: string | null; quantity: number; unitPrice: number; received: number; fixed: boolean; service: boolean };

/** Changes an order the supplier already has. Procurement's go straight to them. Anyone else's, and big increases, are approved first. */
export function ChangeOrder({ po, lines, asks }: { /** Somebody else has to agree, whatever the change. */ asks: boolean; po: { id: string; currency: string; subtotal: number; taxRate: number; approvedTotal: number; limitPct: number; supplier: string; paymentTerms: string; deliveryAddress: string; notes: string; expectedDelivery: string }; lines: CLine[] }) {
  const { run, error, setError, busy, sending } = useAction();
  const [open, setOpen] = useState(false);
  const start = () => ({ l: Object.fromEntries(lines.map(l => [l.id, { q: String(l.quantity), p: String(l.unitPrice) }])), terms: po.paymentTerms, address: po.deliveryAddress, notes: po.notes, date: po.expectedDelivery, reason: "" });
  const [f, setF] = useState(start);
  if (!open) return <button onClick={() => { setF(start()); setOpen(true); }} className={secondary}>Create change order</button>;

  const now = lines.reduce((s, l) => s + Math.round(Number(f.l[l.id].q || 0) * Number(f.l[l.id].p || 0) * 100) / 100, 0), diff = Math.round((now - po.subtotal) * 100) / 100;
  const after = now * (1 + po.taxRate), big = diff > 0 && Math.round(after * 100) > Math.round(po.approvedTotal * (100 + po.limitPct)), held = asks || big;
  const line = (id: string, k: "q" | "p", x: string) => setF({ ...f, l: { ...f.l, [id]: { ...f.l[id], [k]: x } } });
  return (
    <section className="w-full rounded-xl border border-brand/25 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">Change order</h2>
      <p className="mt-1 text-sm text-gray-600">{asks ? `Someone else approves it first, and then ${po.supplier} gets the new version. The order stays as it is until then.` : <>{po.supplier} gets the new version as soon as you send it. If it can&apos;t be sent, the order stays as it is.</>} To buy something that isn&apos;t on this order, raise a request for it.</p>
      <ul className="mt-4 space-y-4">
        {lines.map(l => (
          <li key={l.id} className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_9rem]">
            <p className="col-span-2 self-center text-sm font-medium text-gray-900 sm:col-span-1">{l.description}{l.received > 0 && <span className="block font-normal text-gray-500">{l.fixed ? `${Math.round(l.received * 100)}%` : l.received} already {l.service ? "done" : "arrived"}</span>}</p>
            {l.fixed ? <span className="hidden sm:block" /> : <Field label={`Quantity${l.unit ? ` (${l.unit})` : ""}`}><input type="number" inputMode="decimal" min={l.received || 0.01} step="0.01" value={f.l[l.id].q} onChange={e => line(l.id, "q", e.target.value)} className={field} /></Field>}
            <Field label={l.fixed ? "Amount" : "Unit price"}><input type="number" inputMode="decimal" min="0" step="0.01" value={f.l[l.id].p} onChange={e => line(l.id, "p", e.target.value)} className={field} /></Field>
          </li>
        ))}
      </ul>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Payment terms"><input value={f.terms} onChange={e => setF({ ...f, terms: e.target.value })} className={field} /></Field>
        <Field label="Due date"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} className={field} /></Field>
        <Field label="Deliver to" wide><input value={f.address} onChange={e => setF({ ...f, address: e.target.value })} className={field} /></Field>
        <Field label="Note to the supplier" wide><textarea rows={2} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} className={field} /></Field>
        <Field label="Why is it changing?" wide><input value={f.reason} maxLength={500} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="The supplier reads this too" className={field} /></Field>
      </div>
      {diff !== 0 && <p className={`mt-4 text-sm ${diff > 0 ? "text-amber-800" : "text-gray-600"}`}>{diff > 0 ? `This adds ${money(diff, po.currency)} before tax.` : `This takes off ${money(-diff, po.currency)} before tax.`} Tax changes in proportion.{big && ` It takes the order more than ${po.limitPct}% above the ${money(po.approvedTotal, po.currency)} that was approved, so someone else has to approve it before the supplier is told.`}</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} className={primary} onClick={async () => { if (f.reason.trim().length < 3) return setError("Please say why it's changing"); if (await run("change", { url: `/api/purchase-orders/${po.id}/revise`, body: { reason: f.reason.trim(), paymentTerms: f.terms, deliveryAddress: f.address, notes: f.notes, ...(f.date !== po.expectedDelivery && { expectedDelivery: f.date || null }), lineItems: lines.map(l => ({ id: l.id, quantity: Number(f.l[l.id].q), unitPrice: Number(f.l[l.id].p) })) } })) setOpen(false); }}>{sending ? "Sending…" : held ? "Ask for approval" : "Send the change order"}</button>
        <button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button>
      </div>
    </section>
  );
}

/** Takes back a change that's still waiting for approval. */
export function WithdrawChange({ poId }: { poId: string }) {
  const { run, error, busy } = useAction();
  return <><Err>{error}</Err><button disabled={busy} onClick={() => run("withdraw", { url: `/api/purchase-orders/${poId}/change`, body: { decision: "WITHDRAW" } })} className={`mt-4 ${secondary}`}>Withdraw the change</button></>;
}

/** For an unsent order that costs more than was approved, when nobody has been asked yet. */
export function AskToAgree({ poId }: { poId: string }) {
  const { run, error, busy } = useAction();
  return <><Err>{error}</Err><button disabled={busy} onClick={() => run("ask", { url: `/api/purchase-orders/${poId}/ask`, body: {} })} className={`mt-4 ${primary}`}>{busy ? "Asking…" : "Ask for approval"}</button></>;
}

/** Cancelling can't be undone, so it asks for a reason first and says who will be told. */
export function CancelOrder({ poId, tells }: { poId: string; tells: string | null }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <button onClick={() => setOpen(true)} className={`${secondary} !text-red-700 hover:!border-red-300`}>Cancel this order</button>;
  return (
    <section className="w-full rounded-xl border border-red-200 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">Cancel this order?</h2>
      <p className="mt-1 text-sm text-gray-600">{tells ?? "It hasn't been sent, so no supplier is involved."} This can&apos;t be undone.</p>
      <div className="mt-4"><Field label="Reason"><input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} onClick={() => reason.trim().length < 3 ? setError("Please say why it's being cancelled") : run("cancel", { url: `/api/purchase-orders/${poId}/cancel`, body: { reason: reason.trim() } })} className="h-10 rounded-lg bg-red-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50">{busy ? "Cancelling…" : "Cancel the order"}</button>
        <button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Keep it</button>
      </div>
    </section>
  );
}

/** Takes back a receipt recorded by mistake. It stays on record, marked as voided. */
export function VoidReceipt({ id, number }: { id: string; number: string }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [reason, setReason] = useState("");
  if (!open) return <button onClick={() => setOpen(true)} className={`${secondary} !text-red-700 hover:!border-red-300`}>Void this receipt</button>;
  return (
    <section className="w-full rounded-xl border border-red-200 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">Void {number}?</h2>
      <p className="mt-1 text-sm text-gray-600">Everything on it counts as not received again, and invoices that depended on it go back on hold. The receipt keeps its number and stays on record. This can&apos;t be undone, but you can record the delivery again.</p>
      <div className="mt-4"><Field label="Reason"><input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button disabled={busy} onClick={() => reason.trim().length < 3 ? setError("Please say why it's being voided") : run("void", { url: `/api/receipts/${id}/void`, body: { reason: reason.trim() } })} className="h-10 rounded-lg bg-red-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50">{busy ? "Voiding…" : "Void the receipt"}</button>
        <button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Keep it</button>
      </div>
    </section>
  );
}
