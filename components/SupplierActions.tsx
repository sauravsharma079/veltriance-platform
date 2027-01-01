"use client";

import { useRef, useState } from "react";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import Link from "next/link";

/** Invite, approve or turn down a supplier that's still onboarding. `second` names who can approve instead, when you can't. */
export function OnboardingDecision({ id, name, email, invited, missing, onboarding, second }: { id: string; name: string; email: string | null; invited: boolean; missing: number; onboarding: boolean; second: string[] | null }) {
  const { run, error, busy, sending } = useAction();
  const [sent, setSent] = useState<{ email: string; emailed: boolean; emailNote?: string } | null>(null);
  const [asked, setAsked] = useState<string[] | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const ready = missing === 0, canSend = onboarding && !ready && !!email;
  const send = async (to?: string) => {
    setSent(null);
    const r = await run("invite", { url: `/api/suppliers/${id}/onboarding-invite`, body: { email: to } });
    if (r) { setSent(r.invite as never); setFixing(null); }
  };
  return (
    <div className="mt-4">
      {sent && (
        <p role="status" className={`mb-4 rounded-lg px-4 py-3 text-sm ${sent.emailed ? "bg-brand-soft text-gray-700" : "bg-amber-50 text-amber-900"}`}>
          {sent.emailed ? `Onboarding link emailed to ${sent.email}. Any earlier link has stopped working.` : `The email to ${sent.email} didn't go out: ${sent.emailNote ?? "no reason given"}. Check the address and send it again.`}
        </p>
      )}
      {canSend && fixing === null && <p className="mb-3 break-words text-sm text-gray-600">Their onboarding link goes to {email}. <button disabled={busy} onClick={() => setFixing(email)} className={textButton}>Change email</button></p>}
      {canSend && fixing !== null && (
        <form onSubmit={e => { e.preventDefault(); send(fixing); }} className="mb-4 rounded-xl border border-brand/25 bg-white p-5">
          <Field label={`New email for ${name}`}><input required autoFocus type="email" value={fixing} onChange={e => setFixing(e.target.value)} className={field} /></Field>
          <p className="mt-2 text-sm text-gray-500">The link sent to the old address stops working, and that address is told about the change. Someone else then has to approve this supplier.</p>
          <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{sending === "invite" ? "Sending…" : "Save and send"}</button><button type="button" disabled={busy} onClick={() => setFixing(null)} className={secondary}>Cancel</button></div>
        </form>
      )}
      {asked && <p role="status" className="mb-4 rounded-lg bg-brand-soft px-4 py-3 text-sm text-gray-700">Emailed {names(asked)}. You&apos;ll see here when they&apos;ve decided.</p>}
      <Err>{error}</Err>
      <div className="flex flex-wrap items-start gap-2.5">
        {ready && second && second.length > 0 && !asked && <button disabled={busy} onClick={async () => { const r = await run("ask", { url: `/api/suppliers/${id}/approval-request` }); if (r) setAsked(r.asked as string[]); }} className={primary}>{sending === "ask" ? "Asking…" : "Ask them to approve"}</button>}
        {ready && !second && <button disabled={busy} onClick={() => run("approve", { url: `/api/suppliers/${id}/status`, body: { to: "ACTIVE" } })} className={primary}>{sending === "approve" ? "Approving…" : "Approve"}</button>}
        {canSend && fixing === null && <button disabled={busy} onClick={() => send()} className={primary}>{sending === "invite" ? "Sending…" : invited ? "Send again" : "Send them the onboarding link"}</button>}
        {onboarding && <Link href={`/dashboard/suppliers/${id}/details`} className={`${secondary} inline-flex items-center`}>{ready ? "See or change their details" : "Fill in for them"}</Link>}
        <AskReason label="Turn down" red title={`Turn down ${name}?`} note="They can't be ordered from. Whoever asked for them is told why. You can bring them back into review later." submit="Turn down" call={{ url: `/api/suppliers/${id}/status`, body: { to: "INACTIVE" } }} />
      </div>
    </div>
  );
}

const names = (n: string[]) => (n.length < 2 ? n[0] ?? "" : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

/** Block, retire or bring back a supplier that has been decided on. */
export function SupplierStanding({ id, name, status, approvedBefore, sanctions, openOrders }: { id: string; name: string; status: string; approvedBefore: boolean; sanctions: boolean; openOrders: number }) {
  const { run, error, busy } = useAction();
  const url = `/api/suppliers/${id}/status`;
  const orders = openOrders > 0 ? ` ${openOrders} open order${openOrders === 1 ? " stays" : "s stay"} open, so cancel ${openOrders === 1 ? "it" : "them"} separately if needed.` : "";
  return (
    <>
      {status === "INACTIVE" && approvedBefore && !sanctions && <button disabled={busy} onClick={() => run("use", { url, body: { to: "ACTIVE" } })} className={secondary}>Use them again</button>}
      {(status === "BLOCKED" || (status === "INACTIVE" && !approvedBefore)) && !sanctions && <AskReason label="Send back to review" title={`Review ${name} again?`} note="They stay unavailable until someone approves them." submit="Send to review" call={{ url, body: { to: "PENDING_APPROVAL" } }} />}
      {status === "ACTIVE" && !sanctions && <AskReason label="Send back to review" title={`Review ${name} again?`} note={`Use this to change their bank details. Nobody can order from them, and invoices you haven't approved yet wait, until they're approved again.${orders}`} submit="Send to review" call={{ url, body: { to: "PENDING_APPROVAL" } }} />}
      {status === "ACTIVE" && <AskReason label="Stop using" title={`Stop using ${name}?`} note={`Nobody can start a new order with them. You can use them again at any time.${orders}`} submit="Stop using them" call={{ url, body: { to: "INACTIVE" } }} />}
      {status !== "BLOCKED" && <AskReason label="Block" red title={`Block ${name}?`} note={`Nobody can order from them or sign a contract with them, and they need a full review to come back.${orders}`} submit="Block" call={{ url, body: { to: "BLOCKED" } }} />}
      {error && <div className="w-full"><Err>{error}</Err></div>}
    </>
  );
}

/** Accept or reject one document. */
export function DocumentActions({ supplierId, docId, status, hasFile }: { supplierId: string; docId: string; status: string; hasFile: boolean }) {
  const { run, error, busy } = useAction();
  const [sure, setSure] = useState(false);
  const url = `/api/suppliers/${supplierId}/documents/${docId}`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
      {status === "PENDING" && hasFile && <button disabled={busy} onClick={() => run("accept", { url, method: "PATCH", body: { status: "VERIFIED" } })} className={textButton}>Accept</button>}
      {(status === "PENDING" || status === "VERIFIED") && <AskReason link red label="Reject" title="Reject this document?" note="The supplier sees your reason when they're asked for a new copy." question="What's wrong with it?" submit="Reject" call={{ url, method: "PATCH", body: { status: "REJECTED" } }} />}
      {sure ? <span className="flex gap-3 text-sm"><button disabled={busy} onClick={() => run("remove", { url, method: "DELETE" })} className={`${textButton} !text-red-700`}>Yes, remove it</button><button onClick={() => setSure(false)} className={textButton}>Keep it</button></span>
        : <button onClick={() => setSure(true)} className={`${textButton} !text-gray-500`}>Remove</button>}
      {error && <div className="w-full"><Err>{error}</Err></div>}
    </div>
  );
}

/** Uploads a real file. A document always has something behind it. */
export function UploadDocument({ supplierId, types }: { supplierId: string; types: { value: string; label: string }[] }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  if (!open) return <button onClick={() => setOpen(true)} className={`mt-4 ${secondary}`}>Upload a document</button>;
  return (
    <form ref={form} className="mt-4 rounded-xl border border-brand/25 bg-white p-5" onSubmit={async e => {
      e.preventDefault();
      const f = new FormData(form.current!);
      if (!(f.get("file") as File)?.size) return setError("Choose a file first");
      if (await run("upload", { url: `/api/suppliers/${supplierId}/documents/upload`, body: f })) setOpen(false);
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What is it?"><select name="type" className={field}>{types.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Expires on (if it does)"><input name="expiryDate" type="date" className={field} /></Field>
        <Field label="File (PDF, JPG or PNG, up to 4 MB)" wide><input name="file" type="file" accept="application/pdf,image/jpeg,image/png" className={`${field} file:mr-3 file:rounded file:border-0 file:bg-brand-soft file:px-3 file:py-1 file:text-sm file:text-brand`} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Uploading…" : "Upload"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

const TEXT = { name: "Name", category: "Category", contactName: "Contact name", contactEmail: "Contact email", contactPhone: "Contact phone", website: "Website", addressLine1: "Address", addressLine2: "Address, second line", city: "City", state: "State or region", postalCode: "Postal code", country: "Country", taxId: "Tax ID", paymentTerms: "Payment terms", currency: "Currency" } as const;
const SORTING = { tier: "Tier", groupName: "Group (companies that belong together)", costCenter: "Cost centre", tags: "Tags, separated by commas" } as const;
export type Suggested = Record<keyof typeof SORTING, string[]>;
export type SupplierForm = Record<keyof typeof TEXT | keyof typeof SORTING | "cxmlEndpoint", string> & { poTransmissionMethod: string; assignedUserId: string; preferred: boolean };

/** Sends only what was changed, so two people editing different things don't undo each other. */
export function EditSupplier({ id, start, people, suggested }: { id: string; start: SupplierForm; people: { id: string; name: string }[]; suggested: Suggested }) {
  const { run, error, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(start);
  if (!open) return <button onClick={() => { setF(start); setOpen(true); }} className={secondary}>Edit details</button>;
  const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== start[k as keyof SupplierForm]));
  const set = (k: keyof SupplierForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="w-full rounded-xl border border-brand/25 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">Edit details</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {(Object.keys(TEXT) as (keyof typeof TEXT)[]).map(k => <Field key={k} label={TEXT[k]}><input type={k === "contactEmail" ? "email" : "text"} value={f[k]} onChange={set(k)} className={field} /></Field>)}
        {(Object.keys(SORTING) as (keyof typeof SORTING)[]).map(k => <Field key={k} label={SORTING[k]}><input value={f[k]} list={k === "tags" ? undefined : `s-${k}`} onChange={set(k)} className={field} />{k === "tags" ? suggested.tags.length > 0 && <span className="mt-1 block text-xs text-gray-500">In use: {suggested.tags.slice(0, 12).join(", ")}</span> : <datalist id={`s-${k}`}>{suggested[k].map(v => <option key={v} value={v} />)}</datalist>}</Field>)}
        <Field label="How orders are sent to them"><select value={f.poTransmissionMethod} onChange={set("poTransmissionMethod")} className={field}><option value="EMAIL">Email</option><option value="CXML">cXML, straight to their system</option><option value="MANUAL">Outside the platform</option></select></Field>
        {f.poTransmissionMethod === "CXML" && <Field label="Their cXML address"><input type="url" placeholder="https://" value={f.cxmlEndpoint} onChange={set("cxmlEndpoint")} className={field} /></Field>}
        {people.length > 0 && <Field label="Looked after by (they can edit this supplier)"><select value={f.assignedUserId} onChange={set("assignedUserId")} className={field}><option value="">Nobody in particular</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        <label className="flex items-center gap-2.5 text-sm text-gray-700 sm:col-span-2"><input type="checkbox" checked={f.preferred} onChange={e => setF({ ...f, preferred: e.target.checked })} className="size-4 accent-brand" />Preferred supplier</label>
      </div>
      {start.contactEmail && changed.contactEmail !== undefined && <p className="mt-4 text-sm text-amber-800">{start.contactEmail} is told that the address was changed. If this supplier is in review, or goes back to it, someone other than you has to approve them.</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy || Object.keys(changed).length === 0} onClick={async () => { if (await run("save", { url: `/api/suppliers/${id}`, method: "PATCH", body: changed })) setOpen(false); }} className={primary}>{busy ? "Saving…" : "Save"}</button><button disabled={busy} onClick={() => setOpen(false)} className={secondary}>Cancel</button></div>
    </section>
  );
}

export function SyncSupplier({ id, synced }: { id: string; synced: boolean }) {
  const { run, error, busy } = useAction();
  return <><button disabled={busy} onClick={() => run("sync", { url: `/api/suppliers/${id}/erp-sync`, body: {} })} className={secondary}>{busy ? "Sending…" : synced ? "Update in the ERP" : "Send to the ERP"}</button>{error && <div className="w-full"><Err>{error}</Err></div>}</>;
}
