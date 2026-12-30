"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import CsvUploadModal from "@/components/CsvUploadModal";
import { Confirm, Empty, Head, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { request } from "@/lib/request";
import { ROLES, ROLE_KEYS, type Access, type RoleKey } from "@/lib/settings-words";

const DETAILS = { jobTitle: "Job title", department: "Department", managerId: "Manager", employeeId: "Employee ID", costCenter: "Cost centre", businessUnit: "Business unit", addressLine1: "Address", city: "City", state: "State", postalCode: "Postcode", country: "Country" } as const;
type Detail = keyof typeof DETAILS;
export type Person = { id: string; name: string; email: string; role: RoleKey; access: Access } & Record<Detail, string | null>;
type Seats = { used: number; limit: number | null };
type Invite = { emailed: boolean; link?: string; emailNote?: string } | null;
const ACCESS = { active: { label: "Has access", tone: "good" }, invited: { label: "Invited", tone: "waiting" }, new: { label: "Not invited yet", tone: "waiting" }, off: { label: "Switched off", tone: "quiet" } } as const;
const FIRST: Detail[] = ["managerId", "department"], REST = (Object.keys(DETAILS) as Detail[]).filter(k => !FIRST.includes(k));

export function People({ people, me, seats, departments, costCentres}: { people: Person[]; me: string; seats: Seats; departments: string[]; costCentres: string[] }) {
  const [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(""), [show, setShow] = useState<Access | "">("");
  const [upload, setUpload] = useState(false), [note, setNote] = useState<{ text: string; link?: string } | null>(null);
  const full = seats.limit !== null && seats.used >= seats.limit, waiting = people.filter(p => p.access === "new");
  const words = q.trim().toLowerCase(), rows = people.filter(p => (!show || p.access === show) && (!words || [p.name, p.email, p.department, p.jobTitle].some(x => x?.toLowerCase().includes(words))));
  const told = (name: string, invite: Invite, problem?: string | null) => setNote(problem ? { text: `${name} was added, but the invitation couldn't be made: ${problem}. Send it again from their row.` } : invite?.emailed ? { text: `${name} has been emailed an invitation.` } : { text: `The invitation email to ${name} couldn't be sent. Copy this link and send it to them yourself. It signs in whoever opens it, so send it to nobody else.`, link: invite?.link });
  return (
    <section>
      <Head title="People" note={<>{seats.limit === null ? `${seats.used} ${seats.used === 1 ? "person" : "people"}` : `${seats.used} of ${seats.limit} seats used`}. Anyone switched off doesn&apos;t use a seat.</>}>
        <button onClick={() => setUpload(true)} disabled={full} className={secondary}>Upload a list</button>
        <button onClick={() => { setOpen("add"); setNote(null); }} disabled={full} className={primary}>Add someone</button>
      </Head>
      {full && <div className="mb-5"><Warn as="p">All your seats are in use. Switch off someone who has left, or contact info@veltriance.com to add seats.</Warn></div>}
      {note && <div role="status" className="mb-5 rounded-xl border border-brand/25 bg-white p-4 text-sm text-gray-900"><p>{note.text}</p>{note.link && <input readOnly aria-label="Invitation link" value={note.link} onFocus={e => e.target.select()} className={field} />}</div>}
      {waiting.length > 0 && <InviteAll people={waiting} />}
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add someone</h3><PersonForm people={people} departments={departments} costCentres={costCentres} onClose={() => setOpen(null)} onSaved={r => { const u = r.user as { name: string }; told(u.name, r.invite as Invite, r.inviteError as string | null); setOpen(null); }} /></div>}

      <div className="mb-3 flex flex-wrap gap-2.5">
        <input type="search" aria-label="Search people" placeholder="Search by name, email or department" value={q} onChange={e => setQ(e.target.value)} className={`${field} !mt-0 max-w-sm flex-1`} />
        <select aria-label="Show" value={show} onChange={e => setShow(e.target.value as Access | "")} className={`${field} !mt-0 !w-auto`}><option value="">Everyone</option>{(Object.keys(ACCESS) as Access[]).map(k => <option key={k} value={k}>{ACCESS[k].label}</option>)}</select>
      </div>
      {rows.length === 0 ? <Empty>Nobody matches that.</Empty> : (
        <ul className={`${card} divide-y divide-gray-100`}>
          {rows.map(p => (
            <li key={p.id} className="px-5 py-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-60"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{p.name}{p.id === me && " (you)"}</span>{p.access !== "active" && <TonePill {...ACCESS[p.access]} />}</p><p className="mt-0.5 break-all text-sm text-gray-600">{p.email}</p></div>
                <p className="flex-1 basis-44 text-sm sm:flex-none text-gray-600"><span className="block text-gray-900">{ROLES[p.role].label}</span>{[p.jobTitle, p.department].filter(Boolean).join(", ")}</p>
                <button onClick={() => { setOpen(open === p.id ? null : p.id); setNote(null); }} aria-expanded={open === p.id} aria-label={`Change ${p.name}`} className={textButton}>{open === p.id ? "Close" : "Change"}</button>
              </div>
              {open === p.id && <div className="mt-4 border-t border-gray-100 pt-1"><PersonForm person={p} me={me} people={people} departments={departments} costCentres={costCentres} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />{p.id !== me && <AccessActions p={p} full={full} told={told} note={text => setNote({ text })} />}</div>}
            </li>
          ))}
        </ul>
      )}
      {upload && <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload people", description: "One person in each row. Nobody is emailed until you choose to invite them.", endpoint: "/api/upload/users", templateName: "ocriwa_people_template", headers: ["name", "email", "role", "department", "jobTitle"], requiredHeaders: ["name", "email"], exampleRows: [["Rajesh Kumar", "rajesh.kumar@example.com", "Approver", "Engineering", "Engineering Manager"], ["Priya Sharma", "priya.sharma@example.com", "Requester", "Finance", "Finance Analyst"]] }} />}
    </section>
  );
}

/** One at a time, so a long list can't overrun the email service and each result is known. */
function InviteAll({ people }: { people: Person[] }) {
  const { run, busy } = useAction();
  const [done, setDone] = useState<number | null>(null), [failed, setFailed] = useState<string[]>([]);
  async function go() {
    const list = [...people], bad: string[] = [];
    setFailed([]);
    for (const [i, p] of list.entries()) {
      setDone(i);
      const r = await request(`/api/admin/users/${p.id}/invite`, { method: "POST" }), d = await r.json().catch(() => null) as { invite?: Invite } | null;
      if (!r.ok || !d?.invite?.emailed) bad.push(p.name);
      if (i < list.length - 1) await new Promise(x => setTimeout(x, 600));
    }
    setFailed(bad); setDone(null);
    await run("refresh");
  }
  const n = people.length;
  return (
    <div className="mb-5 rounded-xl border border-amber-300 bg-white p-4">
      <p className="text-sm text-gray-900">{n === 1 ? `${people[0].name} hasn't been invited yet, so they can't sign in.` : `${n} people haven't been invited yet, so they can't sign in.`}</p>
      {failed.length > 0 && <p role="alert" className="mt-2 text-sm text-red-700">These couldn&apos;t be emailed: {failed.join(", ")}. Open their row and choose Send the invitation again to get a link you can pass on.</p>}
      <button disabled={busy || done !== null} onClick={go} className={`${secondary} mt-3`}>{done !== null ? `Inviting ${done + 1}…` : n === 1 ? "Email the invitation" : `Email ${n} invitations`}</button>
    </div>
  );
}

function AccessActions({ p, full, told, note }: { p: Person; full: boolean; told: (name: string, i: Invite) => void; note: (text: string) => void }) {
  const { run, error, busy } = useAction(), url = `/api/admin/users/${p.id}`;
  const [asking, setAsking] = useState(false);
  return (
    <div className="mt-5 border-t border-gray-100 pt-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {(p.access === "invited" || p.access === "new") && <button disabled={busy} onClick={async () => { const r = await run("invite", { url: `${url}/invite` }); if (r) told(p.name, r.invite as Invite); }} className={textButton}>{p.access === "new" ? "Send the invitation" : "Send the invitation again"}</button>}
        {p.access === "off" ? <button disabled={busy || full} onClick={async () => { if (await run("on", { url, method: "PATCH", body: { active: true } })) note(`${p.name} has access again.`); }} className={textButton}>Give access back</button>
          : asking ? (
            <div className="w-full rounded-lg border border-red-200 p-4"><p className="text-sm text-gray-900">{p.name} can&apos;t sign in from that moment. Requests waiting for their approval go to their manager, or to you.</p>
              <div className="mt-3 flex gap-2.5"><button disabled={busy} onClick={async () => { const r = await run("off", { url, method: "PATCH", body: { active: false } }), n = Number(r?.passedOn ?? 0); if (r) note(`${p.name} no longer has access.${n ? ` ${n} waiting ${n === 1 ? "approval was" : "approvals were"} passed on.` : ""}`); }} className="h-9 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{busy ? "Working…" : "Switch off access"}</button><button disabled={busy} onClick={() => setAsking(false)} className={`${secondary} !h-9`}>Cancel</button></div>
            </div>
          ) : <button disabled={busy} onClick={() => setAsking(true)} className={`${textButton} !text-red-700`}>Switch off access</button>}
        <Confirm label="Delete" question={`Delete ${p.name} for good? This is for someone added by mistake. For someone who has left, switch off their access instead.`} yes="Delete" call={{ url, method: "DELETE" }} />
      </div>
      <Err>{error}</Err>
    </div>
  );
}

function PersonForm({ person, me, people, departments, costCentres, onClose, onSaved }: { person?: Person; me?: string; people: Person[]; departments: string[]; costCentres: string[]; onClose: () => void; onSaved: (r: Record<string, unknown>) => void }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState<Record<string, string>>(() => ({ name: person?.name ?? "", email: "", role: person?.role ?? "REQUESTOR", ...Object.fromEntries((Object.keys(DETAILS) as Detail[]).map(k => [k, person?.[k] ?? ""])) }));
  const [more, setMore] = useState(false), set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), own = person?.id === me && !!person;
  const uid = person?.id ?? "new", managers = people.filter(p => p.id !== person?.id && (p.access !== "off" || p.id === f.managerId));
  const input = (k: Detail) => k === "managerId"
    ? <select value={f[k]} onChange={set(k)} className={field}><option value="">Nobody</option>{managers.map(m => <option key={m.id} value={m.id}>{m.name}{m.access === "off" ? " (switched off)" : ""}</option>)}</select>
    : <input value={f[k]} maxLength={160} onChange={set(k)} list={k === "department" ? `dep-${uid}` : k === "costCenter" ? `cc-${uid}` : undefined} className={field} />;
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const { email, ...rest } = f, r = await run("save", person ? { url: `/api/admin/users/${person.id}`, method: "PATCH", body: rest } : { url: "/api/admin/users", body: { ...rest, email } });
    if (r) onSaved(r);
  }
  return (
    <form onSubmit={save}>
      <datalist id={`dep-${uid}`}>{departments.map(d => <option key={d} value={d} />)}</datalist><datalist id={`cc-${uid}`}>{costCentres.map(d => <option key={d} value={d} />)}</datalist>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} maxLength={120} onChange={set("name")} className={field} /></Field>
        {!person && <Field label="Email"><input type="email" value={f.email} onChange={set("email")} className={field} /></Field>}
        <Field label="What they can do"><select value={f.role} disabled={own} onChange={set("role")} className={`${field} disabled:bg-gray-100`}>{ROLE_KEYS.map(k => <option key={k} value={k}>{ROLES[k].label}</option>)}</select><span className="mt-1 block text-sm text-gray-500">{own ? "Only another Admin can change this for you" : ROLES[f.role as RoleKey].can}</span></Field>
        {FIRST.map(k => <Field key={k} label={DETAILS[k]}>{input(k)}{k === "managerId" && <span className="mt-1 block text-sm text-gray-500">Approves their requests when a rule says so</span>}</Field>)}
        {more && REST.map(k => <Field key={k} label={DETAILS[k]}>{input(k)}</Field>)}
      </div>
      {!more && <button type="button" onClick={() => setMore(true)} className={`${textButton} mt-4`}>More details</button>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : person ? "Save" : "Add and invite"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
