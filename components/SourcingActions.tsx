"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";
import { fromLocalInput, toLocalInput } from "@/components/When";
import { Confirm, Tick } from "@/components/settings/parts";
import { useAction } from "@/components/useAction";
import { money } from "@/lib/format";
import { EVENT_TYPE_OPTIONS, MIN_AWARD_REASON } from "@/lib/sourcing-rules";

const api = (id: string, rest = "") => `/api/sourcing/${id}${rest}`;
const move = (id: string, body: object) => ({ url: api(id, "/transition"), body });
type Sent = { name: string; emailed: boolean; emailNote?: string };
const unsent = (list: unknown) => (Array.isArray(list) ? (list as Sent[]) : []).filter(i => !i.emailed).map(i => `${i.name} wasn't emailed: ${i.emailNote ?? "the email didn't go out"}.`).join(" ");

export function SendForQuotes({ id, count }: { id: string; count: number }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <button disabled={busy} onClick={() => run("publish", move(id, { action: "publish" }))} className={primary}>{busy ? "Sending…" : `Send to ${count} supplier${count === 1 ? "" : "s"}`}</button>
      <Err>{error}</Err>
    </div>
  );
}

/** Sets when quotes are due. Once suppliers have it, only a later date is allowed. */
export function DueDate({ id, deadline, label, submit, note, open: startOpen }: { id: string; deadline: string | null; label: string; submit: string; note?: string; open?: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(!!startOpen), [v, setV] = useState("");
  if (!open) return <button onClick={() => { setV(toLocalInput(deadline)); setOpen(true); }} className={secondary}>{label}</button>;
  return (
    <form className="w-full" onSubmit={async e => { e.preventDefault(); if (!v) return setError("Choose a date and time"); if (await run("due", { url: api(id), method: "PATCH", body: { deadline: fromLocalInput(v) } }) && !startOpen) setOpen(false); }}>
      <div className="max-w-xs"><Field label="Quotes are due by"><input type="datetime-local" value={v} onChange={e => setV(e.target.value)} className={field} /></Field></div>
      {note && <p className="mt-2 text-sm text-gray-600">{note}</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : submit}</button>{!startOpen && <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button>}</div>
    </form>
  );
}

export const CloseNow = ({ id, waiting }: { id: string; waiting: number }) => <Confirm label="Stop taking quotes now" yes="Stop now" question={waiting ? `${waiting} supplier${waiting === 1 ? " hasn't" : "s haven't"} replied yet, and won't be able to after this. Stop taking quotes?` : "Everyone has replied. Stop taking quotes and choose?"} call={move(id, { action: "close" })} />;
export const CancelEvent = ({ id, sent }: { id: string; sent: boolean }) => <Confirm label="Cancel this request" yes="Cancel it" question={sent ? "The suppliers you asked are told by email that it's no longer needed. This can't be undone." : "Nobody has been asked yet, so nobody is told. This can't be undone."} call={move(id, { action: "cancel" })} />;

/** One quote to take. Anything but the lowest has to be explained, which is what an auditor asks. */
export function ChooseQuote({ id, currency, quotes, suggested, raisesOrder }: { id: string; currency: string; quotes: { id: string; name: string; total: number; note: string }[]; suggested: string | null; raisesOrder: boolean }) {
  const { run, error, setError, busy } = useAction();
  const lowest = Math.min(...quotes.map(q => q.total));
  const [pick, setPick] = useState(suggested ?? (quotes.length === 1 ? quotes[0].id : "")), [reason, setReason] = useState("");
  const q = quotes.find(x => x.id === pick), dearer = !!q && q.total > lowest;
  const choose = () => {
    if (!q) return setError("Choose one of the quotes");
    if (dearer && reason.trim().length < MIN_AWARD_REASON) return setError("Say in a few words why this one is worth more");
    run("award", move(id, { action: "award", inviteId: q.id, ...(reason.trim() && { reason: reason.trim() }) }));
  };
  return (
    <form className="mt-4" onSubmit={e => { e.preventDefault(); choose(); }}>
      <fieldset>
        <legend className="sr-only">Which quote do you want to take?</legend>
        <ul className="space-y-2.5">
          {quotes.map(x => (
            <li key={x.id}><label className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors ${pick === x.id ? "border-brand bg-brand-soft" : "border-gray-200 bg-white hover:border-gray-300"}`}>
              <input type="radio" name="quote" value={x.id} checked={pick === x.id} onChange={() => { setPick(x.id); setError(null); }} className="mt-0.5 size-4 shrink-0 accent-brand" />
              <span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium text-gray-900">{x.name}</span><span className="block text-sm text-gray-600">{x.note}</span></span>
              <span className="text-sm font-semibold text-gray-900">{money(x.total, currency)}</span>
            </label></li>
          ))}
        </ul>
      </fieldset>
      {q && <div className="mt-4"><Field label={dearer ? `This is ${money(q.total - lowest, currency)} more than the lowest quote. Why is it worth it?` : "Why this one? (optional)"}><textarea rows={2} maxLength={1000} value={reason} onChange={e => { setReason(e.target.value); setError(null); }} className={field} /></Field><p className="mt-1.5 text-sm text-gray-500">Kept for your records. Suppliers don&apos;t see it.</p></div>}
      <Err>{error}</Err>
      <button disabled={busy} className={`mt-4 ${primary}`}>{busy ? "Saving…" : q ? `Choose ${q.name}` : "Choose this supplier"}</button>
      <p className="mt-3 text-sm text-gray-600">{raisesOrder ? "The order is raised straight away. " : ""}The others are thanked by email and told you chose someone else.</p>
    </form>
  );
}

export function AfterAward({ id, contract, order }: { id: string; contract: boolean; order: boolean }) {
  const router = useRouter(), { run, error, busy, sending } = useAction();
  const make = async (what: "contract" | "po") => {
    const r = await run(what, { url: api(id, `/create-${what}`) });
    const made = (r?.contract ?? r?.purchaseOrder) as { id: string } | undefined;
    if (made) router.push(`/dashboard/${what === "contract" ? "contracts" : "purchase-orders"}/${made.id}`);
  };
  if (!contract && !order) return null;
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2.5">
        {contract && <button disabled={busy} onClick={() => make("contract")} className={primary}>{sending === "contract" ? "Creating…" : "Draft a contract"}</button>}
        {order && <button disabled={busy} onClick={() => make("po")} className={contract ? secondary : primary}>{sending === "po" ? "Creating…" : "Create the order"}</button>}
      </div>
      <Err>{error}</Err>
    </div>
  );
}

/** Someone from the supplier list, or a new company. */
export function AddBidder({ id, suppliers, open: live }: { id: string; suppliers: { id: string; name: string; email: string | null }[]; /** Already out for quotes, so they're asked at once. */ open: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [pick, setPick] = useState(""), [f, setF] = useState({ name: "", contactName: "", email: "" });
  const chosen = suppliers.find(s => s.id === pick), isNew = pick === "new";
  const close = () => { setOpen(false); setPick(""); setF({ name: "", contactName: "", email: "" }); };
  if (!open) return <button onClick={() => setOpen(true)} className={textButton}>Add a supplier</button>;
  async function add() {
    if (!pick) return setError("Choose a supplier");
    if (isNew && f.name.trim().length < 2) return setError("Enter the company's name");
    const email = f.email.trim() || chosen?.email;
    if (!email) return setError("Enter an email address to send it to");
    const r = await run("add", { url: api(id, "/invites"), body: isNew ? { name: f.name.trim(), email, ...(f.contactName.trim() && { contactName: f.contactName.trim() }) } : { supplierId: pick, email } });
    const made = (r?.invite as { id: string } | undefined)?.id;
    if (!made) return;
    if (live) {
      const s = await run("send", { url: api(id, `/invites/${made}/send`), body: {} }), missed = unsent(s?.invite ? [s.invite] : []);
      if (missed) return setError(`They've been added, but ${missed}`);
      if (!s) return;
    }
    close();
  }
  return (
    <form className="rounded-xl border border-gray-200 bg-white p-4" onSubmit={e => { e.preventDefault(); add(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Supplier" wide><select autoFocus value={pick} onChange={e => { setPick(e.target.value); setF({ ...f, email: "" }); }} className={field}><option value="" disabled>Choose a supplier</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="new">A company not on the list</option></select></Field>
        {isNew && <><Field label="Company name"><input value={f.name} maxLength={150} onChange={e => setF({ ...f, name: e.target.value })} className={field} /></Field><Field label="Contact's name (optional)"><input value={f.contactName} maxLength={120} onChange={e => setF({ ...f, contactName: e.target.value })} className={field} /></Field></>}
        {pick && <Field label="Email to send it to" wide={isNew}><input type="email" value={f.email} placeholder={chosen?.email ?? undefined} onChange={e => setF({ ...f, email: e.target.value })} className={field} /></Field>}
      </div>
      {isNew && <p className="mt-3 text-sm text-gray-600">They&apos;re added to your suppliers as new. They can quote now, and have to be approved before you can order from them.</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : live ? "Add and send" : "Add"}</button><button type="button" disabled={busy} onClick={() => { close(); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

/** Sends a supplier their link again, to a corrected address if the first was wrong. */
export function BidderActions({ id, invite, draft }: { id: string; invite: { id: string; name: string; email: string; fixed: boolean; sent: boolean }; draft: boolean }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false), [email, setEmail] = useState(invite.email), [sent, setSent] = useState<string | null>(null);
  if (draft) return <Confirm label="Remove" yes="Remove" question={`Take ${invite.name} off this request?`} call={{ url: api(id, `/invites/${invite.id}`), method: "DELETE" }} />;
  const send = async () => {
    setSent(null);
    const r = await run("send", { url: api(id, `/invites/${invite.id}/send`), body: email.trim() && email.trim() !== invite.email ? { email: email.trim() } : {} });
    if (!r) return;
    const missed = unsent([r.invite]);
    if (missed) setError(missed); else { setOpen(false); setSent(`Sent to ${(r.invite as { email: string }).email}`); }
  };
  if (!open) return <div>{sent && <p role="status" className="mb-1 text-sm text-gray-600">{sent}</p>}<button onClick={() => { setEmail(invite.email); setOpen(true); }} className={textButton}>{invite.sent ? "Send again" : "Send the link"}</button></div>;
  return (
    <form className="mt-2 w-full rounded-lg border border-gray-200 bg-white p-4" onSubmit={e => { e.preventDefault(); send(); }}>
      {invite.fixed ? <p className="text-sm text-gray-600">A new link goes to {invite.email}. They&apos;ve already quoted from this address, so it can&apos;t be changed.</p> : <Field label="Send it to"><input autoFocus type="email" value={email} onChange={e => setEmail(e.target.value)} className={field} /></Field>}
      <p className="mt-2 text-sm text-gray-600">Their earlier link stops working.</p>
      <Err>{error}</Err>
      <div className="mt-3 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Sending…" : "Send"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </form>
  );
}

type Item = { key: number; description: string; quantity: string; unit: string; specification: string; targetPrice: string };
type Question = { id: string; text: string; required: boolean };
export type Brief = { title: string; type: string; category: string; currency: string; description: string; deadline: string | null; requiredDate: string; deliveryLocation: string; terms: string; questions: Question[]; items: Omit<Item, "key">[] };
const newItem = (key: number): Item => ({ key, description: "", quantity: "1", unit: "", specification: "", targetPrice: "" });

/** Everything suppliers are asked to quote against. Only while it's being prepared. */
export function EditBrief({ id, brief, categories, currencies, label }: { id: string; brief: Brief; categories: string[]; currencies: string[]; label: string }) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(brief), [items, setItems] = useState<Item[]>([]), [due, setDue] = useState("");
  const begin = () => { setF(brief); setItems(brief.items.length ? brief.items.map((i, key) => ({ ...i, key })) : [newItem(0)]); setDue(toLocalInput(brief.deadline)); setOpen(true); };
  if (!open) return <button onClick={begin} className={secondary}>{label}</button>;
  const set = (k: keyof Brief) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const item = (key: number, k: keyof Item, v: string) => setItems(items.map(i => (i.key === key ? { ...i, [k]: v } : i)));
  async function save() {
    const filled = items.filter(i => i.description.trim() || i.specification.trim() || i.targetPrice);
    if (f.title.trim().length < 3) return setError("Give it a title");
    if (filled.some(i => i.description.trim().length < 2)) return setError("Describe each item");
    if (filled.some(i => !(Number(i.quantity) > 0))) return setError("Quantities must be more than zero");
    if (f.questions.some(q => q.text.trim().length < 3)) return setError("Write each question, or remove it");
    const ok = await run("save", { url: api(id), method: "PATCH", body: {
      title: f.title.trim(), type: f.type, category: f.category || null, currency: f.currency, description: f.description.trim() || null, deadline: fromLocalInput(due), requiredDate: f.requiredDate || null, deliveryLocation: f.deliveryLocation.trim() || null, terms: f.terms.trim() || null,
      questions: f.questions.map(q => ({ ...q, text: q.text.trim() })),
      items: filled.map(i => ({ description: i.description.trim(), quantity: Number(i.quantity), unit: i.unit.trim() || null, specification: i.specification.trim() || null, targetPrice: i.targetPrice === "" ? null : Number(i.targetPrice) })),
    } });
    if (ok) setOpen(false);
  }
  return (
    <form className="space-y-8" onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" wide><input value={f.title} maxLength={200} onChange={set("title")} className={field} /></Field>
        <Field label="What suppliers should know" wide><textarea rows={4} value={f.description} maxLength={5000} onChange={set("description")} className={field} /></Field>
        <Field label="Quotes are due by"><input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} className={field} /></Field>
        <Field label="Needed by (optional)"><input type="date" value={f.requiredDate} onChange={set("requiredDate")} className={field} /></Field>
        <Field label="Deliver to (optional)" wide><input value={f.deliveryLocation} maxLength={300} onChange={set("deliveryLocation")} className={field} /></Field>
        <Field label="What you're asking for"><select value={f.type} onChange={set("type")} className={field}>{EVENT_TYPE_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Currency"><select value={f.currency} onChange={set("currency")} className={field}>{[...new Set([f.currency, ...currencies])].map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Category (optional)" wide><CategoryField value={f.category} all={categories} onChange={v => setF({ ...f, category: v })} /></Field>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-gray-900">Items to price</h3>
        <ul className="mt-3 space-y-4">
          {items.map((i, n) => (
            <li key={i.key} className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
                <div className="col-span-2 sm:col-span-6"><Field label="Item"><input value={i.description} maxLength={300} onChange={e => item(i.key, "description", e.target.value)} className={field} /></Field></div>
                <div className="sm:col-span-2"><Field label="Quantity"><input type="number" inputMode="decimal" min="0" step="any" value={i.quantity} onChange={e => item(i.key, "quantity", e.target.value)} className={field} /></Field></div>
                <div className="sm:col-span-2"><Field label="Unit (optional)"><input value={i.unit} maxLength={20} onChange={e => item(i.key, "unit", e.target.value)} className={field} /></Field></div>
                <div className="col-span-2"><Field label="Target price, private"><input type="number" inputMode="decimal" min="0" step="any" value={i.targetPrice} onChange={e => item(i.key, "targetPrice", e.target.value)} className={field} /></Field></div>
                <div className="col-span-2 sm:col-span-6"><Field label="Specification (optional)"><textarea rows={2} value={i.specification} maxLength={2000} onChange={e => item(i.key, "specification", e.target.value)} className={field} /></Field></div>
              </div>
              {items.length > 1 && <button type="button" aria-label={`Remove item ${n + 1}`} onClick={() => setItems(items.filter(x => x.key !== i.key))} className={`mt-3 ${textButton}`}>Remove</button>}
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setItems([...items, newItem(Math.max(-1, ...items.map(i => i.key)) + 1)])} className={`mt-3 ${textButton}`}>Add another item</button>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-gray-900">Questions for suppliers</h3>
        {f.questions.length > 0 && <ul className="mt-3 space-y-4">{f.questions.map((q, n) => (
          <li key={q.id}>
            <Field label={`Question ${n + 1}`}><input value={q.text} maxLength={500} onChange={e => setF({ ...f, questions: f.questions.map(x => (x.id === q.id ? { ...x, text: e.target.value } : x)) })} className={field} /></Field>
            <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2"><Tick checked={q.required} onChange={v => setF({ ...f, questions: f.questions.map(x => (x.id === q.id ? { ...x, required: v } : x)) })}>They have to answer it</Tick><button type="button" aria-label={`Remove question ${n + 1}`} onClick={() => setF({ ...f, questions: f.questions.filter(x => x.id !== q.id) })} className={textButton}>Remove</button></div>
          </li>
        ))}</ul>}
        {f.questions.length < 30 && <button type="button" onClick={() => setF({ ...f, questions: [...f.questions, { id: `q${Date.now().toString(36)}`, text: "", required: false }] })} className={`mt-3 ${textButton}`}>Add a question</button>}
      </div>

      <Field label="Your terms (optional)"><textarea rows={3} value={f.terms} maxLength={10000} onChange={set("terms")} className={field} /></Field>
      <div>
        <Err>{error}</Err>
        <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Save"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
      </div>
    </form>
  );
}

const CategoryField = ({ value, all, onChange }: { value: string; all: string[]; onChange: (v: string) => void }) => all.length
  ? <select value={value} onChange={e => onChange(e.target.value)} className={field}><option value="">Not set</option>{[...new Set([...(value ? [value] : []), ...all])].map(c => <option key={c}>{c}</option>)}</select>
  : <input value={value} maxLength={80} onChange={e => onChange(e.target.value)} className={field} />;

export function NewSourcing({ categories, currency, currencies, agents }: { categories: string[]; currency: string; currencies: string[]; agents: boolean }) {
  const router = useRouter(), { run, error, setError, busy } = useAction();
  const [f, setF] = useState({ title: "", type: "RFQ", category: "", description: "", currency, deadline: "", requiredDate: "", deliveryLocation: "" });
  const [help, setHelp] = useState(agents), [leaving, setLeaving] = useState(false), waiting = busy || leaving;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function create() {
    if (f.title.trim().length < 3) return setError("Give it a title");
    if (help && f.description.trim().length < 10) return setError("Describe what you need, so the assistant has something to work from");
    const r = await run("make", { url: "/api/sourcing", body: { title: f.title.trim(), type: f.type, category: f.category || null, description: f.description.trim() || null, currency: f.currency, deadline: fromLocalInput(f.deadline), requiredDate: f.requiredDate || null, deliveryLocation: f.deliveryLocation.trim() || null } });
    if (r) { setLeaving(true); router.push(`/dashboard/sourcing/${(r.event as { id: string }).id}${help ? "?setup=1" : ""}`); }
  }
  return (
    <form className="mt-8 max-w-2xl space-y-8" onSubmit={e => { e.preventDefault(); create(); }}>
      <section>
        <Heading>What do you need?</Heading>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Title" wide><input value={f.title} maxLength={200} onChange={set("title")} className={field} /></Field>
          <Field label="Describe it" wide><textarea rows={5} value={f.description} maxLength={5000} onChange={set("description")} className={field} /></Field>
          <p className="text-sm text-gray-500 sm:col-span-2">Say what, how many and to what standard. The suppliers you ask can read this.</p>
          <Field label="What you're asking for"><select value={f.type} onChange={set("type")} className={field}>{EVENT_TYPE_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Category (optional)"><CategoryField value={f.category} all={categories} onChange={v => setF({ ...f, category: v })} /></Field>
        </div>
      </section>
      <section>
        <Heading>When and where</Heading>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Quotes are due by (optional for now)"><input type="datetime-local" value={f.deadline} onChange={set("deadline")} className={field} /></Field>
          <Field label="Needed by (optional)"><input type="date" value={f.requiredDate} onChange={set("requiredDate")} className={field} /></Field>
          <Field label="Deliver to (optional)"><input value={f.deliveryLocation} maxLength={300} onChange={set("deliveryLocation")} className={field} /></Field>
          <Field label="Currency"><select value={f.currency} onChange={set("currency")} className={field}>{currencies.map(c => <option key={c}>{c}</option>)}</select></Field>
        </div>
      </section>
      {agents && <Tick checked={help} onChange={setHelp}>Have the assistant list the items and suggest suppliers from my description</Tick>}
      <div>
        <Err>{error}</Err>
        <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={waiting} className={primary}>{waiting ? "Creating…" : "Continue"}</button><button type="button" disabled={waiting} onClick={() => router.push("/dashboard/sourcing")} className={secondary}>Cancel</button></div>
        <p className="mt-3 text-sm text-gray-600">Nothing is sent until you&apos;ve checked it.</p>
      </div>
    </form>
  );
}
