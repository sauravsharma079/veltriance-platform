"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import CsvUploadModal from "@/components/CsvUploadModal";
import { EntryForm, EntryRow, type Entry } from "@/components/settings/Entry";
import { Confirm, Empty, Head, Tick, card } from "@/components/settings/parts";
import { ReviewersForm, reviewLine, type Team } from "@/components/settings/Who";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import type { Reviewers } from "@/lib/code-reviewers";
import { listLabel } from "@/lib/settings-words";

/** `label` is the description of a code kept in the chart, or the name of one from a list. */
type Part = { id: string; name: string; isRequired: boolean; linkedLookupType: string | null; count: number; values: Entry[] };
export type Chart = { id: string; name: string; code: string; currency: string; companyCode: string | null; isActive: boolean; reviewers: Reviewers | null; parts: Part[] };
/** The list's name in a sentence: "the GL accounts list". */
const listWords = (type: string) => listLabel(type).toLowerCase().replace(/^gl\b/, "GL");
const LONG = 20;

export function Codes({ charts, lists, currency, team }: { charts: Chart[]; lists: string[]; currency: string; team: Team }) {
  const [open, setOpen] = useState<string | null>(charts.length === 1 ? charts[0].id : null), [editing, setEditing] = useState<string | null>(null);
  return (
    <section>
      <Head title="Chart of accounts" note="How spending is coded for your accounts. Set up one chart for each company you buy for. Requesters choose the chart first, then its codes, and their orders and invoices take the same ones."><button onClick={() => setEditing("add")} className={primary}>Add a chart</button></Head>
      {editing === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a chart of accounts</h3><ChartForm currency={currency} team={team} onClose={() => setEditing(null)} /></div>}
      {charts.length === 0 ? <Empty>No chart of accounts yet. Requests can be made without one.</Empty> : <ul className={`${card} divide-y divide-gray-100`}>{charts.map(c => {
        const review = reviewLine(c.reviewers, team);
        return (
          <li key={c.id} className="px-5 py-4">
            <div className="flex flex-wrap items-start gap-x-5 gap-y-2"><div className="min-w-0 flex-1 basis-56"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{c.name}</span>{!c.isActive && <TonePill label="Not offered" tone="quiet" />}</p><p className="mt-0.5 break-words text-sm text-gray-600">{[c.code, c.currency, c.companyCode && `company ${c.companyCode}`].filter(Boolean).join(", ")}</p>{review && <p className="mt-0.5 break-words text-sm text-gray-600">{review}</p>}</div>
              <button onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id} aria-label={`${open === c.id ? "Hide" : "Show"} codes of ${c.name}`} className={textButton}>{open === c.id ? "Hide codes" : "Show codes"}</button>
              <button onClick={() => setEditing(editing === c.id ? null : c.id)} aria-expanded={editing === c.id} aria-label={`Edit ${c.name}`} className={textButton}>{editing === c.id ? "Close" : "Edit"}</button>
              <Confirm label="Delete" about={c.name} question={`Delete "${c.name}" and all its codes?`} yes="Delete" call={{ url: `/api/admin/coa/${c.id}`, method: "DELETE" }} /></div>
            {editing === c.id && <div className="mt-3 border-t border-gray-100 pt-1"><ChartForm c={c} currency={currency} team={team} onClose={() => setEditing(null)} /></div>}
            {open === c.id && <ChartDetail c={c} lists={lists} team={team} />}
          </li>
        );
      })}</ul>}
    </section>
  );
}

function ChartDetail({ c, lists, team }: { c: Chart; lists: string[]; team: Team }) {
  const { run, error, busy } = useAction(), url = `/api/admin/coa/${c.id}`;
  const [adding, setAdding] = useState(false), [upload, setUpload] = useState(false);
  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      <h3 className="text-sm font-semibold text-gray-900">Parts of the code</h3>
      {c.parts.length === 0 && <p className="mt-1 text-sm text-gray-600">Add the parts your codes are made of, such as cost centre and account.</p>}
      <ol className="mt-3 space-y-3">{c.parts.map((p, i) => <PartCard key={p.id} p={p} place={i + 1} url={url} team={team} />)}</ol>
      {adding ? <AddPart chart={c.id} lists={lists} onClose={() => setAdding(false)} /> : c.parts.length < 5 && <button onClick={() => setAdding(true)} className={`${textButton} mt-3`}>Add a part</button>}
      <Err>{error}</Err>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
        {c.parts.some(p => !p.linkedLookupType) && <button onClick={() => setUpload(true)} className={textButton}>Upload codes</button>}
        <button disabled={busy} onClick={() => run("toggle", { url, method: "PATCH", body: { isActive: !c.isActive } })} className={textButton}>{c.isActive ? "Stop offering it" : "Offer it again"}</button>
      </div>
      {upload && <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload codes", description: `Adds codes to ${c.name}. For the segment, use the name of the part or its number.`, endpoint: "/api/upload/coa-values", extraBody: { coaId: c.id }, templateName: "ocriwa_account_codes_template", headers: ["segment", "code", "description"], requiredHeaders: ["segment", "code", "description"], exampleRows: c.parts.filter(p => !p.linkedLookupType).slice(0, 2).map((p, i) => [p.name, `${(i + 6) * 100}`, "What this code is for"]) }} />}
    </div>
  );
}

function PartCard({ p, place, url, team }: { p: Part; place: number; url: string; team: Team }) {
  const { run, error, busy } = useAction();
  const [doing, setDoing] = useState<"add" | "name" | null>(null), [shown, setShown] = useState(false), [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(""), [name, setName] = useState(p.name);
  const list = p.linkedLookupType, w = q.trim().toLowerCase(), rows = p.values.filter(v => !w || v.code.toLowerCase().includes(w) || v.label.toLowerCase().includes(w));
  return (
    <li className="rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2"><p className="min-w-0 flex-1 basis-40 break-words text-sm font-medium text-gray-900">{place}. {p.name}<span className="block font-normal text-gray-600">{p.count === 1 ? "1 code" : `${p.count} codes`}{list && ` from the ${listWords(list)} list`}</span></p>
        <button onClick={() => { setDoing(doing === "name" ? null : "name"); setName(p.name); }} aria-expanded={doing === "name"} aria-label={`Edit the part ${p.name}`} className={textButton}>Edit</button>
        <Confirm label="Delete" about={`the part ${p.name}`} question={list ? `Delete the part "${p.name}"? The list itself stays.` : `Delete the part "${p.name}" and its codes?`} yes="Delete" call={{ url, method: "PATCH", body: { removeSegmentId: p.id } }} /></div>
      {doing === "name" && <form onSubmit={async e => { e.preventDefault(); if (await run("name", { url, method: "PATCH", body: { segmentId: p.id, name } })) setDoing(null); }} className="mt-3 flex flex-wrap items-end gap-2.5"><div className="min-w-48 flex-1"><Field label="Name of the part"><input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} className={field} /></Field></div><button disabled={busy} className={primary}>Save</button><button type="button" onClick={() => setDoing(null)} className={secondary}>Cancel</button></form>}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2"><Tick checked={p.isRequired} onChange={v => run("req", { url, method: "PATCH", body: { segmentId: p.id, isRequired: v } })}>Has to be filled in</Tick>
        <button onClick={() => setDoing(doing === "add" ? null : "add")} aria-label={`Add a code to ${p.name}`} className={textButton}>Add a code</button>
        {p.count > 0 && <button onClick={() => setShown(!shown)} aria-expanded={shown} aria-label={`${shown ? "Hide" : "Show"} codes in ${p.name}`} className={textButton}>{shown ? "Hide codes" : "Show codes"}</button>}</div>
      <Err>{error}</Err>
      {p.isRequired && p.count === 0 && <p className="mt-2 text-sm text-amber-900">There&apos;s nothing to choose from yet, so nobody is asked for this. Add its codes, or untick it if you don&apos;t use it.</p>}
      {doing === "add" && <div className="mt-3 border-t border-gray-100">{list ? <EntryForm list={list} team={team} onClose={() => setDoing(null)} /> : <CodeForm part={p.id} url={url} team={team} onClose={() => setDoing(null)} />}</div>}
      {shown && <div className="mt-3 border-t border-gray-100 pt-3">
        {list && <p className="mb-2 text-sm text-gray-600">These are on the {listWords(list)} list, so what you change here changes everywhere that list is used.</p>}
        {p.values.length > LONG && <input type="search" aria-label={`Search codes in ${p.name}`} placeholder="Search these codes" value={q} onChange={e => setQ(e.target.value)} className={`${field} !mt-0 mb-2 max-w-sm`} />}
        <ul className="max-h-[32rem] divide-y divide-gray-100 overflow-y-auto">{rows.map(v => <li key={v.id} className="py-2.5 pr-1">{list ? <EntryRow e={v} list={list} team={team} open={open === v.id} onOpen={on => setOpen(on ? v.id : null)} /> : <CodeRow v={v} part={p.id} url={url} team={team} open={open === v.id} onOpen={on => setOpen(on ? v.id : null)} />}</li>)}{rows.length === 0 && <li className="py-2.5 text-sm text-gray-600">Nothing matches that.</li>}</ul>
        {p.count > p.values.length && <p className="mt-2 text-sm text-gray-600">Showing the first {p.values.length} of {p.count}.</p>}
      </div>}
    </li>
  );
}

function CodeRow({ v, part, url, team, open, onOpen }: { v: Entry; part: string; url: string; team: Team; open: boolean; onOpen: (on: boolean) => void }) {
  const review = reviewLine(v.reviewers, team);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><p className="min-w-0 flex-1 basis-48 break-words text-sm text-gray-900">{v.code}<span className="ml-2 text-gray-600">{v.label}</span>{review && <span className="block text-gray-600">{review}</span>}</p>
        <button onClick={() => onOpen(!open)} aria-expanded={open} aria-label={`Edit ${v.code}`} className={textButton}>{open ? "Close" : "Edit"}</button>
        <Confirm label="Delete" about={v.code} question={`Delete ${v.code}? Requests that already use it keep it.`} yes="Delete" call={{ url, method: "PATCH", body: { removeValueId: v.id } }} /></div>
      {open && <div className="mt-3 border-t border-gray-100"><CodeForm v={v} part={part} url={url} team={team} onClose={() => onOpen(false)} /></div>}
    </>
  );
}

function CodeForm({ v, part, url, team, onClose }: { v?: Entry; part: string; url: string; team: Team; onClose: () => void }) {
  const { run, error, busy } = useAction(), [code, setCode] = useState(v?.code ?? ""), [description, setDescription] = useState(v?.label ?? ""), [who, setWho] = useState<Reviewers | null>(v?.reviewers ?? null), [added, setAdded] = useState("");
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault(); setAdded("");
    if (v) { if (await run("save", { url, method: "PATCH", body: { valueId: v.id, code, description, reviewers: who } })) onClose(); return; }
    if (await run("add", { url: "/api/admin/coa", body: { type: "value", segmentId: part, code, description, reviewers: who } })) { setAdded(code.trim()); setCode(""); setDescription(""); setWho(null); }
  }
  return (
    <form onSubmit={save} className="pt-3">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Code"><input autoFocus={!!v} value={code} maxLength={60} onChange={e => setCode(e.target.value)} className={field} /></Field><Field label="What it's for"><input value={description} maxLength={160} onChange={e => setDescription(e.target.value)} className={field} /></Field></div>
      {v && code.trim() !== v.code && <p className="mt-2 text-sm text-gray-600">What&apos;s already booked with {v.code} keeps that code. New requests use the new one.</p>}
      <div className="mt-4"><ReviewersForm {...team} value={who} onChange={setWho} what="code" /></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap items-center gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : v ? "Save" : "Add code"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>{v ? "Cancel" : "Close"}</button>{added && !busy && <p role="status" className="text-sm text-good">Added {added}</p>}</div>
    </form>
  );
}

function ChartForm({ c, currency, team, onClose }: { c?: Chart; currency: string; team: Team; onClose: () => void }) {
  const { run, error, busy } = useAction(), [who, setWho] = useState<Reviewers | null>(c?.reviewers ?? null);
  const [f, setF] = useState({ name: c?.name ?? "", code: c?.code ?? "", currency: c?.currency ?? currency, companyCode: c?.companyCode ?? "" }), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("save", c ? { url: `/api/admin/coa/${c.id}`, method: "PATCH", body: { ...f, reviewers: who } } : { url: "/api/admin/coa", body: { type: "coa", ...f, reviewers: who } })) onClose(); }}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} maxLength={120} placeholder="India operations" onChange={set("name")} className={field} /></Field><Field label="Code"><input value={f.code} maxLength={40} placeholder="IN01" onChange={set("code")} className={field} /></Field>
        <Field label="Currency"><input value={f.currency} maxLength={3} onChange={set("currency")} className={`${field} uppercase`} /></Field><Field label="Company code in your accounts (optional)"><input value={f.companyCode} maxLength={40} onChange={set("companyCode")} className={field} /></Field>
      </div>
      <div className="mt-4"><ReviewersForm {...team} value={who} onChange={setWho} what="chart" /></div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : c ? "Save" : "Add chart"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
function AddPart({ chart, lists, onClose }: { chart: string; lists: string[]; onClose: () => void }) {
  const { run, error, busy } = useAction(), [name, setName] = useState(""), [from, setFrom] = useState(""), [isRequired, setRequired] = useState(false);
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("add", { url: "/api/admin/coa", body: { type: "segment", coaId: chart, name, isRequired, linkedLookupType: from || null } })) onClose(); }} className="mt-3 rounded-lg border border-gray-200 p-4">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Name of the part"><input value={name} maxLength={80} placeholder="Cost centre" onChange={e => setName(e.target.value)} className={field} /></Field><Field label="Where its codes come from"><select value={from} onChange={e => setFrom(e.target.value)} className={field}><option value="">Codes you add here</option>{lists.map(l => <option key={l} value={l}>The {listWords(l)} list</option>)}</select></Field><div className="sm:col-span-2"><Tick checked={isRequired} onChange={setRequired}>Has to be filled in</Tick></div></div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add part"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
