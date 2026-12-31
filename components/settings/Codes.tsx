"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import CsvUploadModal from "@/components/CsvUploadModal";
import { Confirm, Empty, Head, Tick, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { listLabel } from "@/lib/settings-words";

type Part = { id: string; name: string; isRequired: boolean; linkedLookupType: string | null; count: number; values: { id: string; code: string; description: string }[] };
export type Chart = { id: string; name: string; code: string; currency: string; companyCode: string | null; isActive: boolean; parts: Part[] };

export function Codes({ charts, lists, currency }: { charts: Chart[]; lists: string[]; currency: string }) {
  const [open, setOpen] = useState<string | null>(charts.length === 1 ? charts[0].id : null);
  return (
    <section>
      <Head title="Account codes" note="How spending is coded for your accounts. Set up one chart for each company you buy for. Requests are coded as they're made, and their orders and invoices take the same code."><button onClick={() => setOpen("add")} className={primary}>Add a chart</button></Head>
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a chart of accounts</h3><AddChart currency={currency} onClose={() => setOpen(null)} /></div>}
      {charts.length === 0 ? <Empty>No account codes yet. Requests can be made without them.</Empty> : <ul className={`${card} divide-y divide-gray-100`}>{charts.map(c => (
        <li key={c.id} className="px-5 py-4">
          <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{c.name}</span>{!c.isActive && <TonePill label="Not offered" tone="quiet" />}</p><p className="mt-0.5 break-words text-sm text-gray-600">{[c.code, c.currency, c.companyCode && `company ${c.companyCode}`].filter(Boolean).join(", ")}</p></div>
            <button onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id} aria-label={`Open ${c.name}`} className={textButton}>{open === c.id ? "Close" : "Open"}</button></div>
          {open === c.id && <ChartDetail c={c} lists={lists} />}
        </li>))}</ul>}
    </section>
  );
}

function ChartDetail({ c, lists }: { c: Chart; lists: string[] }) {
  const { run, error, busy } = useAction(), url = `/api/admin/coa/${c.id}`;
  const [adding, setAdding] = useState<string | null>(null), [shown, setShown] = useState<string | null>(null), [upload, setUpload] = useState(false);
  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      <h3 className="text-sm font-semibold text-gray-900">Parts of the code</h3>
      {c.parts.length === 0 && <p className="mt-1 text-sm text-gray-600">Add the parts your codes are made of, such as cost centre and account.</p>}
      <ol className="mt-3 space-y-3">{c.parts.map((p, i) => (
        <li key={p.id} className="rounded-lg border border-gray-200 p-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><p className="min-w-0 flex-1 basis-40 break-words text-sm font-medium text-gray-900">{i + 1}. {p.name}<span className="block font-normal text-gray-600">{p.linkedLookupType ? `Uses the ${listLabel(p.linkedLookupType).toLowerCase().replace(/^gl\b/, "GL")} list` : p.count === 1 ? "1 code" : `${p.count} codes`}</span></p>
            <Tick checked={p.isRequired} onChange={v => run("req", { url, method: "PATCH", body: { segmentId: p.id, isRequired: v } })}>Has to be filled in</Tick>
            {!p.linkedLookupType && <><button onClick={() => setAdding(adding === p.id ? null : p.id)} aria-label={`Add a code to ${p.name}`} className={textButton}>Add a code</button>{p.count > 0 && <button onClick={() => setShown(shown === p.id ? null : p.id)} aria-expanded={shown === p.id} aria-label={`${shown === p.id ? "Hide" : "Show"} codes in ${p.name}`} className={textButton}>{shown === p.id ? "Hide codes" : "Show codes"}</button>}</>}</div>
          {p.isRequired && p.count === 0 && <p className="mt-2 text-sm text-amber-900">There&apos;s nothing to choose from yet, so nobody is asked for this. {p.linkedLookupType ? "Add entries to the list" : "Add its codes"}, or untick it if you don&apos;t use it.</p>}
          {adding === p.id && <AddCode part={p.id} onClose={() => setAdding(null)} />}
          {shown === p.id && <><ul className="mt-3 max-h-80 divide-y divide-gray-100 overflow-y-auto border-t border-gray-100">{p.values.map(v => <li key={v.id} className="flex flex-wrap items-center gap-3 py-2 text-sm"><span className="min-w-0 flex-1 break-words text-gray-900">{v.code}<span className="ml-2 text-gray-600">{v.description}</span></span><Confirm label="Remove" question={`Stop offering ${v.code}? Requests that already use it keep it.`} yes="Remove" call={{ url, method: "PATCH", body: { removeValueId: v.id } }} /></li>)}</ul>{p.count > p.values.length && <p className="mt-2 text-sm text-gray-600">Showing the first {p.values.length} of {p.count}.</p>}</>}
        </li>))}</ol>
      {adding === "part" ? <AddPart chart={c.id} lists={lists} onClose={() => setAdding(null)} /> : c.parts.length < 5 && <button onClick={() => setAdding("part")} className={`${textButton} mt-3`}>Add a part</button>}
      <Err>{error}</Err>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
        {c.parts.some(p => !p.linkedLookupType) && <button onClick={() => setUpload(true)} className={textButton}>Upload codes</button>}
        <button disabled={busy} onClick={() => run("toggle", { url, method: "PATCH", body: { isActive: !c.isActive } })} className={textButton}>{c.isActive ? "Stop offering it" : "Offer it again"}</button>
        <Confirm label="Delete" question={`Delete "${c.name}" and all its codes?`} yes="Delete" call={{ url, method: "DELETE" }} />
      </div>
      {upload && <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload codes", description: `Adds codes to ${c.name}. For the segment, use the name of the part or its number.`, endpoint: "/api/upload/coa-values", extraBody: { coaId: c.id }, templateName: "ocriwa_account_codes_template", headers: ["segment", "code", "description"], requiredHeaders: ["segment", "code", "description"], exampleRows: c.parts.filter(p => !p.linkedLookupType).slice(0, 2).map((p, i) => [p.name, `${(i + 6) * 100}`, "What this code is for"]) }} />}
    </div>
  );
}

function AddChart({ currency, onClose }: { currency: string; onClose: () => void }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ name: "", code: "", currency, companyCode: "" }), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("add", { url: "/api/admin/coa", body: { type: "coa", ...f } })) onClose(); }}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} maxLength={120} placeholder="India operations" onChange={set("name")} className={field} /></Field><Field label="Code"><input value={f.code} maxLength={40} placeholder="IN01" onChange={set("code")} className={field} /></Field>
        <Field label="Currency"><input value={f.currency} maxLength={3} onChange={set("currency")} className={`${field} uppercase`} /></Field><Field label="Company code in your accounts (optional)"><input value={f.companyCode} maxLength={40} onChange={set("companyCode")} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add chart"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
function AddPart({ chart, lists, onClose }: { chart: string; lists: string[]; onClose: () => void }) {
  const { run, error, busy } = useAction(), [name, setName] = useState(""), [from, setFrom] = useState(""), [isRequired, setRequired] = useState(false);
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("add", { url: "/api/admin/coa", body: { type: "segment", coaId: chart, name, isRequired, linkedLookupType: from || null } })) onClose(); }} className="mt-3 rounded-lg border border-gray-200 p-4">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Name of the part"><input value={name} maxLength={80} placeholder="Cost centre" onChange={e => setName(e.target.value)} className={field} /></Field><Field label="Where its codes come from"><select value={from} onChange={e => setFrom(e.target.value)} className={field}><option value="">Codes you add here</option>{lists.map(l => <option key={l} value={l}>The {listLabel(l).toLowerCase()} list</option>)}</select></Field><div className="sm:col-span-2"><Tick checked={isRequired} onChange={setRequired}>Has to be filled in</Tick></div></div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add part"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
function AddCode({ part, onClose }: { part: string; onClose: () => void }) {
  const { run, error, busy } = useAction(), [code, setCode] = useState(""), [description, setDescription] = useState("");
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("add", { url: "/api/admin/coa", body: { type: "value", segmentId: part, code, description } })) { setCode(""); setDescription(""); } }} className="mt-3 border-t border-gray-100 pt-3">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Code"><input value={code} maxLength={60} onChange={e => setCode(e.target.value)} className={field} /></Field><Field label="What it's for"><input value={description} maxLength={160} onChange={e => setDescription(e.target.value)} className={field} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add code"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Close</button></div>
    </form>
  );
}
