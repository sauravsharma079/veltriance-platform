"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BankLines } from "@/components/BankFields";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { day, money } from "@/lib/format";
import { ACCEPT, FILE_HELP } from "@/lib/file-help";
import type { ReadResult } from "@/lib/invoice-read";
import { dueFromTerms } from "@/lib/invoice-rules";
import { request } from "@/lib/request";

const act = (id: string, body: object) => ({ url: `/api/invoices/${id}/action`, body });
const today = () => new Date().toISOString().slice(0, 10);

export function ApproveInvoice({ id }: { id: string }) {
  const { run, error, busy } = useAction();
  return <div><button disabled={busy} onClick={() => run("approve", act(id, { action: "approve" }))} className={primary}>{busy ? "Approving…" : "Approve"}</button><Err>{error}</Err></div>;
}

export function CheckAgain({ id }: { id: string }) {
  const { run, error, busy } = useAction();
  const [same, setSame] = useState(false);
  return (
    <div>
      <button disabled={busy} onClick={async () => { setSame(false); const r = await run("rematch", act(id, { action: "rematch" })); if ((r?.match as { status?: string } | undefined)?.status === "EXCEPTION") setSame(true); }} className={secondary}>{busy ? "Checking…" : "Check again"}</button>
      {same && !busy && <p role="status" className="mt-2 text-sm text-gray-600">Checked just now. It still doesn&apos;t match.</p>}
      <Err>{error}</Err>
    </div>
  );
}

export const OverrideInvoice = ({ id }: { id: string }) => <AskReason label="Approve anyway" title="Approve it even though it doesn't match?" note="It's cleared for payment as it stands. Your reason is kept on record for auditors." question="Why is that right?" submit="Approve anyway" call={act(id, { action: "override" })} />;

export const RejectInvoice = ({ id, number, tells, approved }: { id: string; number: string; tells: string | null; approved?: boolean }) => (
  <AskReason label={approved ? "Stop payment" : "Reject"} red title={approved ? `Stop payment of ${number}?` : `Reject ${number}?`} note={`${approved ? "It's rejected and can no longer be paid. Do this only if the money hasn't left yet. " : ""}A corrected invoice can be entered later with the same number.${tells ? ` ${tells} They see your reason.` : ""}`} submit={approved ? "Stop payment" : "Reject"} call={act(id, { action: "reject" })} />
);

/** Where the money goes. Only the end of the number is shown until someone needs the rest, and the history says who did. */
export function PayTo({ id, text, whose, open }: { id: string; text: string; whose: string; open: boolean }) {
  const [full, setFull] = useState<[string, string][] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const show = async () => {
    setBusy(true); setError(null);
    try { const res = await request(`/api/invoices/${id}/account`), j = await res.json().catch(() => null); if (res.ok) setFull(j.lines); else setError(j?.error ?? "The details didn't load. Please try again."); }
    catch { setError("Couldn't reach the server. Check your connection and try again."); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
      <p className="text-gray-600">Pay into {whose}</p>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-4 gap-y-1"><p className="break-words font-medium text-gray-900">{text}</p>{open && !full && <button type="button" disabled={busy} onClick={show} className={textButton}>{busy ? "Opening…" : "Show all of it"}</button>}</div>
      {full && <BankLines lines={full} />}
      <Err>{error}</Err>
    </div>
  );
}

export function PayInvoice({ id, tells, account }: { id: string; tells: string | null; /** The one shown above, so a change in between is caught. */ account: string }) {
  const { run, error, setError, busy } = useAction();
  const [ref, setRef] = useState(""), [on, setOn] = useState(today);
  return (
    <form className="mt-4" onSubmit={e => { e.preventDefault(); if (!ref.trim()) return setError("Enter the payment reference"); run("paid", act(id, { action: "mark_paid", reference: ref.trim(), account, ...(on && { paidOn: on }) })); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Payment reference (bank or UTR number)"><input value={ref} maxLength={100} onChange={e => setRef(e.target.value)} className={field} /></Field>
        <Field label="Paid on"><input type="date" required max={today()} value={on} onChange={e => setOn(e.target.value)} className={field} /></Field>
      </div>
      {tells && <p className="mt-3 text-sm text-gray-600">{tells}</p>}
      <Err>{error}</Err>
      <button disabled={busy} className={`mt-4 ${primary}`}>{busy ? "Saving…" : "Mark as paid"}</button>
    </form>
  );
}

const fileField = `${field} file:mr-3 file:rounded file:border-0 file:bg-brand-soft file:px-3 file:py-1 file:text-sm file:font-medium file:text-brand`;

/** Uploads one file and returns what went wrong, or null. */
async function sendFile(url: string, file: File): Promise<string | null> {
  const body = new FormData(); body.set("file", file);
  try { const res = await request(url, { method: "POST", body }); return res.ok ? null : (await res.json().catch(() => null))?.error ?? "The file didn't upload"; }
  catch { return "The file didn't upload"; }
}

export function AttachFile({ id, replace, problem }: { id: string; replace: boolean; problem: string | null }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(!!problem);
  const [file, setFile] = useState<File | null>(null);
  if (!open) return <button onClick={() => setOpen(true)} className={replace ? textButton : secondary}>{replace ? "Replace it" : "Attach the original"}</button>;
  return (
    <form className="max-w-lg" onSubmit={async e => {
      e.preventDefault();
      if (!file) return setError("Choose a file first");
      const body = new FormData(); body.set("file", file);
      if (await run("file", { url: `/api/invoices/${id}/file`, body })) { setOpen(false); setFile(null); }
    }}>
      <Field label={`The supplier's invoice (${FILE_HELP})`}><input type="file" accept={ACCEPT} onChange={e => setFile(e.target.files?.[0] ?? null)} className={fileField} /></Field>
      <Err>{error ?? (problem && `The invoice was saved, but not the file: ${problem}`)}</Err>
      <div className="mt-3 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Uploading…" : "Attach"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

type Rules = { pricePct: number; qtyPct: number; autoApprove: boolean; aiRead: boolean };
export function InvoiceRules({ start, canEdit, reader }: { start: Rules; canEdit: boolean; reader: string | null }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ price: String(start.pricePct), qty: String(start.qtyPct), auto: start.autoApprove, ai: start.aiRead });
  if (!open) return (
    <p className="mt-6 text-sm text-gray-600">
      An invoice can be up to {start.pricePct}% over the order price{start.qtyPct > 0 ? ` and ${start.qtyPct}% over the quantity delivered` : ", and never more than was delivered"}. {start.autoApprove ? "If everything matches, it's approved automatically." : "Every invoice waits for a person to approve it."}{start.aiRead && reader && ` ${reader} can read attached invoices for your team.`}{" "}
      {canEdit ? <button onClick={() => { setF({ price: String(start.pricePct), qty: String(start.qtyPct), auto: start.autoApprove, ai: start.aiRead }); setOpen(true); }} className={textButton}>Change these rules</button> : "An Admin can change this."}
    </p>
  );
  const save = async () => {
    const pricePct = Number(f.price), qtyPct = Number(f.qty);
    if (!f.price.trim() || !f.qty.trim() || ![pricePct, qtyPct].every(n => n >= 0 && n <= 25)) return setError("Use a number from 0 to 25");
    if (await run("rules", { url: "/api/invoices/settings", method: "PUT", body: { pricePct, qtyPct, autoApprove: f.auto, aiRead: f.ai } })) setOpen(false);
  };
  return (
    <section className="mt-6 max-w-3xl rounded-xl border border-brand/25 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">Invoice rules</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Price may be over the order by (%)"><input inputMode="decimal" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} className={field} /></Field>
        <Field label="Quantity may be over what was delivered by (%)"><input inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} className={field} /></Field>
        <label className="flex items-start gap-2.5 text-sm text-gray-700 sm:col-span-2"><input type="checkbox" checked={f.auto} onChange={e => setF({ ...f, auto: e.target.checked })} className="mt-0.5 size-4 shrink-0 accent-brand" />Approve automatically when everything matches. Invoices with tax the order doesn&apos;t mention still wait for a person.</label>
        {(reader || f.ai) && <label className="flex items-start gap-2.5 text-sm text-gray-700 sm:col-span-2"><input type="checkbox" checked={f.ai} onChange={e => setF({ ...f, ai: e.target.checked })} className="mt-0.5 size-4 shrink-0 accent-brand" /><span>Let AI read invoices your team attaches and fill in the figures for them to check. The file is sent to {reader ?? "an AI company"}, along with the item descriptions on the order. Depending on the plan in use, that company may keep the file and use it to improve its products.</span></label>}
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} onClick={save} className={primary}>{busy ? "Saving…" : "Save rules"}</button><button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </section>
  );
}

export function ChooseOrder({ options, chosen }: { options: { id: string; label: string; ready: boolean }[]; chosen: string }) {
  const router = useRouter();
  const [loading, start] = useTransition();
  const group = (ready: boolean) => options.filter(o => o.ready === ready).map(o => <option key={o.id} value={o.id}>{o.label}</option>);
  return (
    <Field label={loading ? "Which order is it for? Loading…" : "Which order is it for?"}>
      <select value={chosen} disabled={loading} onChange={e => start(() => router.replace(`/dashboard/invoices/new?po=${e.target.value}`))} className={field}>
        <option value="" disabled>Choose an order</option>
        {options.some(o => o.ready) && <optgroup label="Delivered, not yet invoiced">{group(true)}</optgroup>}
        {options.some(o => !o.ready) && <optgroup label="Other orders">{group(false)}</optgroup>}
      </select>
    </Field>
  );
}

type Line = { id: string; description: string; unit: string | null; itemType: string; ordered: number; unitPrice: number; received: number; invoiced: number; invoiceable: number; /** Where the order books it. */ code: string | null };
type Row = { poLineId: string | null; description: string; q: string; p: string };
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** What the supplier wrote. The total is typed too, so a slip in any figure shows up before saving. */
export function NewInvoice({ poId, currency, terms, lines, reader, sites, usual }: { poId: string; currency: string; terms: string | null; lines: Line[]; reader: string | null; /** Only when there's a choice, each with where it's paid. */ sites: { id: string; name: string; paid: string }[]; usual: string }) {
  const router = useRouter();
  const { run, error, setError, busy } = useAction();
  const [opening, start] = useTransition();
  const [site, setSite] = useState(usual), from = sites.find(s => s.id === site);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ number: "", date: today(), due: "", tax: "", total: "", notes: "" });
  const [rows, setRows] = useState<Row[]>(() => lines.map(l => ({ poLineId: l.id, description: l.description, q: l.invoiceable > 0 ? String(l.invoiceable) : "", p: String(l.unitPrice) })));
  const [reading, setReading] = useState(false), [readError, setReadError] = useState<string | null>(null);
  // What the AI had doubts about, once it has filled the form in. From then on a person has to say they checked it.
  const [notes, setNotes] = useState<string[] | null>(null);
  const [checked, setChecked] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const row = (i: number, patch: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const used = rows.filter(r => Number(r.q) > 0);
  const net = r2(used.reduce((s, r) => s + r2(Number(r.q) * Number(r.p)), 0)), sum = r2(net + (Number(f.tax) || 0));
  const differs = f.total.trim() !== "" && Math.abs(Number(f.total) - sum) > 0.01;
  const due = f.date && !f.due ? dueFromTerms(new Date(f.date), terms) : null;

  async function read() {
    if (!file) return;
    setReading(true); setError(null); setReadError(null); setNotes(null);
    try {
      const body = new FormData(); body.set("file", file); body.set("purchaseOrderId", poId);
      const res = await request("/api/invoices/read", { method: "POST", body }), r = await res.json().catch(() => null) as ReadResult | null;
      if (!res.ok || !r || r.ok === false) return setReadError((r as { error?: string } | null)?.error ?? "The AI couldn't read this file. Type the figures in instead");
      setF({ number: r.number, date: r.date, due: r.due, tax: r.tax, total: r.total, notes: f.notes });
      setRows([...lines.map(l => { const i = r.items.find(x => x.poLineId === l.id); return { poLineId: l.id, description: l.description, q: i?.q ?? "", p: i?.p ?? String(l.unitPrice) }; }), ...r.items.filter(i => !i.poLineId)]);
      setNotes(r.notes); setChecked(false);
    } catch { setReadError("Couldn't reach the server. Check your connection and try again."); }
    finally { setReading(false); }
  }
  const openFile = () => { if (file) { const u = URL.createObjectURL(file); window.open(u, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(u), 60_000); } };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (notes && !checked) return setError("Check the figures against the original, then tick the box to say you have");
    if (!used.length) return setError("Enter a quantity for at least one item");
    if (used.some(r => !r.description.trim())) return setError("Describe the extra item");
    if (used.some(r => r.p.trim() === "" || !(Number(r.p) >= 0))) return setError("Enter a price for every item");
    if (!(Number(f.total) >= 0) || !(Number(f.tax || 0) >= 0)) return setError("Check the tax and total. They must be numbers");
    const r = await run("save", { url: "/api/invoices", body: { purchaseOrderId: poId, siteId: site && site !== usual ? site : null, invoiceNumber: f.number, invoiceDate: f.date, dueDate: f.due || null, subtotal: net, taxAmount: Number(f.tax) || 0, totalAmount: Number(f.total), notes: f.notes.trim() || null, lines: used.map(l => ({ poLineId: l.poLineId, description: l.description.trim(), quantity: Number(l.q), unitPrice: Number(l.p), lineTotal: r2(Number(l.q) * Number(l.p)) })) } });
    if (!r) return;
    const to = `/dashboard/invoices/${(r.invoice as { id: string }).id}`;
    // The invoice is saved by now, so a failed upload is explained there instead of inviting a second save here.
    const problem = file ? await sendFile(`/api/invoices/${(r.invoice as { id: string }).id}/file`, file) : null;
    start(() => router.push(problem ? `${to}?file=${encodeURIComponent(problem)}` : to));
  }

  const original = <Field label={`The supplier's original (${FILE_HELP})`}><input type="file" accept={ACCEPT} disabled={reading} onChange={e => { setFile(e.target.files?.[0] ?? null); setChecked(false); setReadError(null); }} className={fileField} /></Field>;
  return (
    <form onSubmit={save} className="space-y-8">
      {reader && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="text-base font-semibold text-gray-900">Fill it in from the file</h2>
          <p className="mt-1 text-sm text-gray-600">Choose the supplier&apos;s invoice and {reader} reads the figures into this form for you to check. It replaces anything you&apos;ve typed.</p>
          <div className="mt-4 max-w-lg">{original}</div>
          <button type="button" disabled={!file || reading || busy || opening} onClick={read} className={`mt-3 ${secondary}`}>{reading ? "Reading, up to a minute…" : "Read it for me"}</button>
          {notes && <div role="status" className="mt-4 border-t border-gray-200 pt-4 text-sm text-gray-700">
            <p>Filled in below. Compare every figure with the original before you save. <button type="button" onClick={openFile} className={textButton}>Open the original</button></p>
            {notes.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900">{notes.map(n => <li key={n}>{n}.</li>)}</ul>}
          </div>}
          <Err>{readError}</Err>
        </section>
      )}
      {sites.length > 1 && <div className="max-w-lg"><Field label="Which of their sites is it from?"><select value={site} onChange={e => setSite(e.target.value)} className={field}>{!usual && <option value="">It doesn&apos;t say</option>}{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>{from && <p className={`mt-1 text-sm ${usual && site !== usual ? "text-amber-900" : "text-gray-500"}`}>{from.paid}{usual && site !== usual && `. Bills for this order usually come from ${sites.find(s => s.id === usual)?.name}`}</p>}</div>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Supplier's invoice number"><input required maxLength={60} value={f.number} onChange={set("number")} className={field} /></Field>
        <Field label="Invoice date"><input required type="date" value={f.date} onChange={set("date")} className={field} /></Field>
        <div><Field label="Due date (if it gives one)"><input type="date" value={f.due} onChange={set("due")} className={field} /></Field>{due && <p className="mt-1 text-sm text-gray-500">Otherwise {day(due)}, from the order&apos;s terms</p>}</div>
      </div>
      <section>
        <h2 className="text-base font-semibold text-gray-900">Items</h2>
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {rows.map((r, i) => { const l = lines.find(x => x.id === r.poLineId); return (
            <li key={r.poLineId ?? `x${i}`} className="grid grid-cols-2 gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_7rem_9rem]">
              <div className="col-span-2 min-w-0 self-center sm:col-span-1">
                {l ? <><p className="break-words text-sm font-medium text-gray-900">{l.description}</p><p className="mt-0.5 text-sm text-gray-500">Ordered {l.ordered}, {l.itemType === "SERVICES" ? "done" : "delivered"} {l.received}{l.invoiced > 0 && `, already billed ${l.invoiced}`}</p>{l.code && <p className="mt-0.5 break-words text-sm text-gray-500">Booked to {l.code}</p>}</>
                  : <Field label="Extra item, not on the order"><input value={r.description} maxLength={300} onChange={e => row(i, { description: e.target.value })} className={field} /></Field>}
              </div>
              <Field label={`Quantity${l?.unit ? ` (${l.unit})` : ""}`}><input type="number" inputMode="decimal" min="0" step="0.01" value={r.q} onChange={e => row(i, { q: e.target.value })} className={field} /></Field>
              <Field label="Unit price"><input type="number" inputMode="decimal" min="0" step="0.01" value={r.p} onChange={e => row(i, { p: e.target.value })} className={field} /></Field>
            </li>
          ); })}
        </ul>
        <button type="button" onClick={() => setRows([...rows, { poLineId: null, description: "", q: "1", p: "" }])} className={`mt-3 ${textButton}`}>Add an item that isn&apos;t on the order</button>
      </section>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`Tax (${currency})`}><input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={f.tax} onChange={set("tax")} className={field} /></Field>
        <Field label={`Total on the invoice (${currency})`}><input required type="number" inputMode="decimal" min="0" step="0.01" value={f.total} onChange={set("total")} className={field} /></Field>
        {!reader && <div className="sm:col-span-2">{original}</div>}
        <Field label="Notes (optional)" wide><input value={f.notes} maxLength={1000} onChange={set("notes")} className={field} /></Field>
      </div>
      <div>
        <p className={`text-sm ${differs ? "text-amber-900" : "text-gray-600"}`}>The items and tax add up to {money(sum, currency)}.{differs && ` That isn't the ${money(Number(f.total), currency)} on the invoice. Check your typing. If the supplier's own sums are wrong, save it and it will be held.`}</p>
        {notes && <label className="mt-4 flex items-start gap-2.5 text-sm text-gray-700"><input type="checkbox" checked={checked} onChange={e => { setChecked(e.target.checked); setError(null); }} className="mt-0.5 size-4 shrink-0 accent-brand" />I&apos;ve checked these figures against the original</label>}
        <Err>{error}</Err>
        <button disabled={busy || opening || reading} className={`mt-4 ${primary}`}>{busy || opening ? "Checking…" : "Save and check"}</button>
      </div>
    </form>
  );
}
