"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";
import { Confirm, Tick } from "@/components/settings/parts";
import { useAction } from "@/components/useAction";
import { CONTRACT_TYPE_OPTIONS } from "@/lib/contract-rules";

const api = (id: string, rest = "") => `/api/contracts/${id}${rest}`;
const move = (id: string, body: object) => ({ url: api(id, "/transition"), body });
type Invite = { name: string; email: string; emailed: boolean; emailNote?: string; link?: string };

export function ShareDraft({ id, quiet }: { id: string; /** Not the main thing to do here. */ quiet?: boolean }) {
  const { run, error, busy } = useAction();
  return <div><button disabled={busy} onClick={() => run("share", move(id, { action: "share" }))} className={quiet ? secondary : primary}>{busy ? "Sharing…" : "Share with the supplier"}</button><Err>{error}</Err></div>;
}

export function AskToApprove({ id, people }: { id: string; people: { id: string; name: string }[] }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [who, setWho] = useState(people.length === 1 ? people[0].id : "");
  const ask = () => run("submit", move(id, { action: "submit", ...(who && { approverId: who }) }));
  // With nobody else able to, an Admin decides their own: there's nobody to choose.
  if (!open) return <div><button disabled={busy} onClick={() => (people.length ? setOpen(true) : ask())} className={primary}>{busy ? "Asking…" : "Ask for approval"}</button><Err>{error}</Err></div>;
  return (
    <form className="w-full" onSubmit={e => { e.preventDefault(); ask(); }}>
      <div className="max-w-sm"><Field label="Who should approve it?"><select autoFocus value={who} onChange={e => setWho(e.target.value)} className={field}><option value="">Anyone who can approve</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></div>
      <p className="mt-2 text-sm text-gray-600">They&apos;re told by email. The text is locked until they decide, and if they approve, it goes straight out for signature.</p>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Asking…" : "Ask"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

export function DecideContract({ id, signers }: { id: string; signers: number }) {
  const { run, error, busy } = useAction();
  return (
    <div className="mt-4">
      <p className="text-sm text-gray-600">If you approve, {signers === 2 ? "both" : `all ${signers}`} people who sign are emailed their own link.</p>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap items-start gap-2.5">
        <button disabled={busy} onClick={() => run("approve", move(id, { action: "approve" }))} className={primary}>{busy ? "Approving…" : "Approve"}</button>
        <AskReason label="Send it back" title="Send it back for changes?" note="It becomes a draft again. Your reason goes to the person who owns it, not to the supplier." question="What needs to change?" submit="Send it back" call={move(id, { action: "return" })} />
      </div>
    </div>
  );
}
export const TakeBack = ({ id }: { id: string }) => <AskReason label="Take it back" title="Take it back?" note="It becomes a draft again, so the text can be changed. It has to be approved again afterwards." question="Why?" submit="Take it back" call={move(id, { action: "return" })} />;
export const WithdrawContract = ({ id, signed }: { id: string; signed: number }) => <AskReason label="Take it back to change it" title="Take it back from signature?" note={`It becomes a draft again and has to be approved again. ${signed ? "Signatures already given no longer count. " : ""}Links already sent stop opening it, and the people who sign aren't told, so let them know yourself. The supplier doesn't see your reason.`} question="Why?" submit="Take it back" call={move(id, { action: "withdraw" })} />;
export const TerminateContract = ({ id, notice }: { id: string; notice: number }) => <AskReason red label="Terminate this contract" title="Terminate this contract?" note={`This marks it as ended here. It doesn't tell the supplier, so give them notice the way the contract says${notice ? ` (${notice} days' notice is on record)` : ""}. They can read your reason if they open their link. This can't be undone.`} question="Why is it ending?" submit="Terminate" call={move(id, { action: "terminate" })} />;
export const CancelContract = ({ id, shared }: { id: string; shared: boolean }) => <Confirm label="Cancel this contract" yes="Cancel it" question={shared ? "Links already sent stop working. The supplier isn't told, so let them know yourself. This can't be undone." : "It hasn't been shared with the supplier. This can't be undone."} call={move(id, { action: "cancel" })} />;

/** Writes the next version. Refused if someone else saved one first, so nobody's work is lost without them knowing. */
export function EditText({ id, body, version, live }: { id: string; body: string; version: number; /** The supplier is reading it. */ live: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [text, setText] = useState(body), [note, setNote] = useState(""), [from, setFrom] = useState(version);
  if (!open) return <button onClick={() => { setText(body); setFrom(version); setNote(""); setOpen(true); }} className={secondary}>{body.trim() ? "Edit the text" : "Write the text"}</button>;
  const save = async () => {
    if (!text.trim()) return setError("Write the text first");
    if (text.trim() === body.trim()) return setError("Nothing has changed yet");
    if (await run("save", { url: api(id, "/versions"), body: { body: text, basedOn: from, ...(note.trim() && { changeNote: note.trim() }) } })) setOpen(false);
  };
  return (
    <form className="w-full" onSubmit={e => { e.preventDefault(); save(); }}>
      <Field label="Contract text"><textarea autoFocus rows={24} value={text} maxLength={200000} onChange={e => setText(e.target.value)} className={`${field} leading-relaxed`} /></Field>
      <div className="mt-4"><Field label="What did you change? (optional)"><input value={note} maxLength={500} onChange={e => setNote(e.target.value)} className={field} /></Field></div>
      <p className="mt-2 text-sm text-gray-600">Saved as a new version, and earlier ones are kept.{live ? " The supplier sees the new text and is told by email." : ""}</p>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Save new version"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

export const PrintButton = () => <button onClick={() => window.print()} className={textButton}>Print or save as PDF</button>;

type Contact = { name: string; email: string } | null;
export function AddSigner({ id, us, them, supplier }: { id: string; /** Suggested for each side, when they aren't on it yet. */ us: Contact; them: Contact; supplier: string }) {
  const { run, error, setError, busy } = useAction();
  const [party, setParty] = useState<"BUYER" | "SUPPLIER" | null>(null), [f, setF] = useState({ name: "", email: "", title: "" });
  const begin = (p: "BUYER" | "SUPPLIER") => { const c = p === "BUYER" ? us : them; setF({ name: c?.name ?? "", email: c?.email ?? "", title: "" }); setParty(p); };
  if (!party) return <div className="flex flex-wrap gap-x-6 gap-y-2"><button onClick={() => begin("SUPPLIER")} className={textButton}>Add someone from {supplier}</button><button onClick={() => begin("BUYER")} className={textButton}>Add someone on your side</button></div>;
  const add = async () => {
    if (f.name.trim().length < 2) return setError("Enter their name");
    if (!f.email.trim()) return setError("Enter their email address");
    if (await run("add", { url: api(id, "/signatories"), body: { party, name: f.name.trim(), email: f.email.trim(), ...(f.title.trim() && { title: f.title.trim() }) } })) setParty(null);
  };
  return (
    <form className="rounded-xl border border-gray-200 bg-white p-4" onSubmit={e => { e.preventDefault(); add(); }}>
      <h3 className="text-sm font-semibold text-gray-900">{party === "BUYER" ? "Someone on your side" : `Someone from ${supplier}`}</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input autoFocus value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} className={field} /></Field>
        <Field label="Job title (optional)"><input value={f.title} maxLength={120} onChange={e => setF({ ...f, title: e.target.value })} className={field} /></Field>
        <Field label="Email" wide><input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add"}</button><button type="button" disabled={busy} onClick={() => { setParty(null); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

export function SignerActions({ id, signer, canSend, canRemove }: { id: string; signer: { id: string; name: string; email: string; sent: boolean }; canSend: boolean; canRemove: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [email, setEmail] = useState(signer.email), [done, setDone] = useState<{ text: string; link?: string } | null>(null);
  const send = async () => {
    setDone(null);
    const r = await run("send", { url: api(id, `/signatories/${signer.id}/invite`), body: email.trim() && email.trim() !== signer.email ? { email: email.trim() } : {} }), i = r?.invite as Invite | undefined;
    if (!i) return;
    if (i.emailed) { setOpen(false); setDone({ text: `Sent to ${i.email}` }); }
    // Only ever their own link, for the person it belongs to.
    else if (i.link) { setOpen(false); setDone({ text: `The email didn't go out: ${i.emailNote}.`, link: i.link }); }
    else setError(`The email didn't go out: ${i.emailNote}.`);
  };
  return (
    <div className={open ? "w-full" : ""}>
      {done && <p role="status" className="mb-1 text-sm text-gray-600">{done.text} {done.link && <a href={done.link} className="font-medium text-brand underline-offset-2 hover:underline">Open your link here instead</a>}</p>}
      {!open ? (
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {canSend && <button onClick={() => { setEmail(signer.email); setOpen(true); }} className={textButton}>{signer.sent ? "Send again" : "Send the link"}</button>}
          {canRemove && <Confirm label="Remove" yes="Remove" question={`Take ${signer.name} off this contract?${signer.sent ? " Their link stops working." : ""}`} call={{ url: api(id, `/signatories/${signer.id}`), method: "DELETE" }} />}
        </div>
      ) : (
        <form className="mt-2 rounded-lg border border-gray-200 bg-white p-4" onSubmit={e => { e.preventDefault(); send(); }}>
          <Field label="Send it to"><input autoFocus type="email" value={email} onChange={e => setEmail(e.target.value)} className={field} /></Field>
          <p className="mt-2 text-sm text-gray-600">Their earlier link stops working.</p>
          <Err>{error}</Err>
          <div className="mt-3 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Sending…" : "Send"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
        </form>
      )}
    </div>
  );
}

export function WriteComment({ id, shared, supplier }: { id: string; /** The supplier has it open, so they can be written to. */ shared: boolean; supplier: string }) {
  const { run, error, setError, busy } = useAction();
  const [text, setText] = useState(""), [to, setTo] = useState<"team" | "supplier">("team");
  const send = async () => {
    if (!text.trim()) return setError("Write something first");
    if (await run("say", { url: api(id, "/comments"), body: { body: text.trim(), internal: to === "team" || !shared } })) setText("");
  };
  return (
    <form className="mt-4" onSubmit={e => { e.preventDefault(); send(); }}>
      <Field label={shared ? "Write a comment" : "Write a note for your team"}><textarea rows={3} maxLength={5000} value={text} onChange={e => setText(e.target.value)} className={field} /></Field>
      {shared && <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-2"><legend className="sr-only">Who can read it</legend>{([["team", "Only your team reads it"], ["supplier", `${supplier} reads it too, and is emailed`]] as const).map(([k, l]) => <label key={k} className="flex cursor-pointer items-start gap-2.5 text-sm text-gray-900"><input type="radio" name="to" checked={to === k} onChange={() => setTo(k)} className="mt-0.5 size-4 accent-brand" />{l}</label>)}</fieldset>}
      <Err>{error}</Err>
      <button disabled={busy} className={`mt-3 ${secondary}`}>{busy ? "Saving…" : shared && to === "supplier" ? "Send" : "Save note"}</button>
    </form>
  );
}

export type Details = { title: string; type: string; supplierId: string; description: string; value: string; currency: string; startDate: string; endDate: string; autoRenew: boolean; noticeDays: string };
type Choices = { suppliers: { id: string; name: string; ready: boolean }[]; currencies: string[] };
const NEW = "new";
const detailsProblem = (f: Details, nv: { name: string; email: string }) => f.title.trim().length < 3 ? "Give it a title" : f.supplierId === NEW && (nv.name.trim().length < 2 || !nv.email.trim()) ? "Enter the new supplier's name and email" : f.startDate && f.endDate && f.endDate < f.startDate ? "The end date can't be before the start date" : f.autoRenew && !f.endDate ? "Say when it ends, so it's clear when it renews" : null;
const detailsBody = (f: Details, supplierId: string) => ({ title: f.title.trim(), type: f.type, supplierId: supplierId || null, description: f.description.trim() || null, value: f.value === "" ? null : Number(f.value), currency: f.currency, startDate: f.startDate || null, endDate: f.endDate || null, autoRenew: f.autoRenew, noticeDays: f.noticeDays === "" ? 0 : Number(f.noticeDays) });

function DetailFields({ value: f, onChange, choices, nv, onNew }: { value: Details; onChange: (f: Details) => void; choices: Choices; nv: { name: string; email: string }; onNew: (v: { name: string; email: string }) => void }) {
  const set = (k: keyof Details) => (e: { target: { value: string } }) => onChange({ ...f, [k]: e.target.value });
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label="Title" wide><input value={f.title} maxLength={200} onChange={set("title")} className={field} /></Field>
      <Field label="Kind of contract"><select value={f.type} onChange={set("type")} className={field}>{CONTRACT_TYPE_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Supplier"><select value={f.supplierId} onChange={set("supplierId")} className={field}><option value="">Not chosen yet</option>{choices.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}{s.ready ? "" : " (being onboarded)"}</option>)}<option value={NEW}>A company not on the list</option></select></Field>
      {f.supplierId === NEW && <>
        <Field label="Company name"><input value={nv.name} maxLength={150} onChange={e => onNew({ ...nv, name: e.target.value })} className={field} /></Field>
        <Field label="Contact's email"><input type="email" value={nv.email} onChange={e => onNew({ ...nv, email: e.target.value })} className={field} /></Field>
        <p className="text-sm text-gray-600 sm:col-span-2">They&apos;re added to your suppliers as new. You can write and agree the contract now, but only a non-disclosure agreement can be signed before they&apos;re approved.</p>
      </>}
      <Field label="What it's for (optional)" wide><textarea rows={3} value={f.description} maxLength={2000} onChange={set("description")} className={field} /></Field>
      <Field label="Value (optional)"><input type="number" inputMode="decimal" min="0" step="any" value={f.value} onChange={set("value")} className={field} /></Field>
      <Field label="Currency"><select value={f.currency} onChange={set("currency")} className={field}>{[...new Set([f.currency, ...choices.currencies])].map(c => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Starts (optional)"><input type="date" value={f.startDate} onChange={set("startDate")} className={field} /></Field>
      <Field label="Ends (optional)"><input type="date" value={f.endDate} onChange={set("endDate")} className={field} /></Field>
      <Field label="Days' notice to leave"><input type="number" inputMode="numeric" min="0" max="365" step="1" value={f.noticeDays} onChange={set("noticeDays")} className={field} /></Field>
      <div className="self-end pb-2"><Tick checked={f.autoRenew} onChange={v => onChange({ ...f, autoRenew: v })}>Renews by itself</Tick></div>
    </div>
  );
}

/** Saves details, first adding the supplier when it's a new one. */
function useDetails(start: Details) {
  const action = useAction();
  const [f, setF] = useState(start), [nv, setNv] = useState({ name: "", email: "" });
  const supplier = async (): Promise<string | null> => {
    if (f.supplierId !== NEW) return f.supplierId;
    const r = await action.run("supplier", { url: "/api/suppliers", body: { name: nv.name.trim(), contactEmail: nv.email.trim() } }), id = (r?.supplier as { id: string } | undefined)?.id;
    if (!id) return null;
    setF(x => ({ ...x, supplierId: id })); // so trying again doesn't add them twice
    return id;
  };
  return { ...action, f, setF, nv, setNv, supplier };
}

export function EditDetails({ id, details, choices }: { id: string; details: Details; choices: Choices }) {
  const d = useDetails(details), [open, setOpen] = useState(false);
  if (!open) return <button onClick={() => { d.setF(details); setOpen(true); }} className={secondary}>Change this</button>;
  const save = async () => {
    const no = detailsProblem(d.f, d.nv);
    if (no) return d.setError(no);
    const supplierId = await d.supplier();
    if (supplierId === null) return;
    if (await d.run("save", { url: api(id), method: "PATCH", body: detailsBody(d.f, supplierId) })) setOpen(false);
  };
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <DetailFields value={d.f} onChange={d.setF} choices={choices} nv={d.nv} onNew={d.setNv} />
      <p className="mt-3 text-sm text-gray-600">This doesn&apos;t change the wording. If the text mentions a date or an amount, edit that too.</p>
      <Err>{d.error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={d.busy} className={primary}>{d.busy ? "Saving…" : "Save"}</button><button type="button" disabled={d.busy} onClick={() => { setOpen(false); d.setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

export function NewContract({ choices, currency, agents }: { choices: Choices; currency: string; agents: boolean }) {
  const router = useRouter();
  const d = useDetails({ title: "", type: "MSA", supplierId: "", description: "", value: "", currency, startDate: "", endDate: "", autoRenew: false, noticeDays: "60" });
  const [help, setHelp] = useState(agents), [leaving, setLeaving] = useState(false), waiting = d.busy || leaving;
  const create = async () => {
    const no = detailsProblem(d.f, d.nv);
    if (no) return d.setError(no);
    const supplierId = await d.supplier();
    if (supplierId === null) return;
    const r = await d.run("make", { url: "/api/contracts", body: detailsBody(d.f, supplierId) });
    if (r) { setLeaving(true); router.push(`/dashboard/contracts/${(r.contract as { id: string }).id}${help ? "?draft=1" : ""}`); }
  };
  return (
    <form className="mt-8 max-w-2xl" onSubmit={e => { e.preventDefault(); create(); }}>
      <Heading>The basics</Heading>
      <DetailFields value={d.f} onChange={d.setF} choices={choices} nv={d.nv} onNew={d.setNv} />
      {agents && <div className="mt-6"><Tick checked={help} onChange={setHelp}>Have the assistant write a first draft using your clause library</Tick></div>}
      <Err>{d.error}</Err>
      <div className="mt-6 flex flex-wrap gap-2.5"><button disabled={waiting} className={primary}>{waiting ? "Creating…" : "Continue"}</button><button type="button" disabled={waiting} onClick={() => router.push("/dashboard/contracts")} className={secondary}>Cancel</button></div>
      <p className="mt-3 text-sm text-gray-600">Nothing goes to the supplier until you share it.</p>
    </form>
  );
}

export type Clause = { id: string; title: string; category: string; body: string; fallbackBody: string | null; guidance: string | null; required: boolean; active: boolean };
export function ClauseForm({ clause, label, link }: { clause?: Clause; label: string; link?: boolean }) {
  const { run, error, setError, busy } = useAction();
  const start = { title: clause?.title ?? "", category: clause?.category ?? "", body: clause?.body ?? "", fallbackBody: clause?.fallbackBody ?? "", guidance: clause?.guidance ?? "", required: clause?.required ?? false };
  const [open, setOpen] = useState(false), [f, setF] = useState(start);
  if (!open) return <button onClick={() => { setF(start); setOpen(true); }} className={link ? textButton : primary}>{label}</button>;
  const set = (k: "title" | "category" | "body" | "fallbackBody" | "guidance") => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (f.title.trim().length < 2) return setError("Give it a name");
    if (f.category.trim().length < 2) return setError("Say what it's about, for example Payment");
    if (f.body.trim().length < 10) return setError("Write your usual wording");
    if (await run("save", { url: `/api/contract-clauses${clause ? `/${clause.id}` : ""}`, method: clause ? "PATCH" : "POST", body: { title: f.title.trim(), category: f.category.trim(), body: f.body.trim(), fallbackBody: f.fallbackBody.trim() || null, guidance: f.guidance.trim() || null, required: f.required } })) setOpen(false);
  };
  return (
    <form className="w-full rounded-xl border border-brand/25 bg-white p-5" onSubmit={e => { e.preventDefault(); save(); }}>
      <Heading>{clause ? `Change ${clause.title}` : "New clause"}</Heading>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input autoFocus value={f.title} maxLength={150} onChange={set("title")} className={field} /></Field>
        <Field label="What it's about"><input value={f.category} maxLength={60} onChange={set("category")} className={field} /></Field>
        <Field label="Your usual wording" wide><textarea rows={5} value={f.body} maxLength={10000} onChange={set("body")} className={field} /></Field>
        <Field label="Wording you'd settle for (optional)" wide><textarea rows={4} value={f.fallbackBody} maxLength={10000} onChange={set("fallbackBody")} className={field} /></Field>
        <Field label="When it's fine to give way (optional)" wide><textarea rows={2} value={f.guidance} maxLength={3000} onChange={set("guidance")} className={field} /></Field>
      </div>
      <p className="mt-2 text-sm text-gray-600">The last two are for your team and the assistant, not for suppliers.</p>
      <div className="mt-4"><Tick checked={f.required} onChange={v => setF({ ...f, required: v })}>Every contract has to have it</Tick></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Save"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}
export function ClauseActions({ clause }: { clause: Clause }) {
  const { run, error, busy } = useAction();
  return (
    <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-2">
      <ClauseForm clause={clause} label="Change" link />
      <button disabled={busy} onClick={() => run("use", { url: `/api/contract-clauses/${clause.id}`, method: "PATCH", body: { active: !clause.active } })} className={textButton}>{clause.active ? "Stop using it" : "Use it again"}</button>
      <Confirm label="Delete" yes="Delete" question={`Delete “${clause.title}”? Contracts already written keep their wording.`} call={{ url: `/api/contract-clauses/${clause.id}`, method: "DELETE" }} />
      <Err>{error}</Err>
    </div>
  );
}
