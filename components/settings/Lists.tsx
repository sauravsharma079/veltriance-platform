"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import CsvUploadModal from "@/components/CsvUploadModal";
import { Confirm, Empty, Head, card } from "@/components/settings/parts";
import { useAction } from "@/components/useAction";
import { listLabel, listUse } from "@/lib/settings-words";

export type Entry = { id: string; code: string; label: string; parentCode: string | null };
const PAGE = 200;

export function Lists({ types, list, entries }: { types: { type: string; count: number }[]; list: string; entries: Entry[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(""), [upload, setUpload] = useState(false), [name, setName] = useState("");
  const tree = list === "COMMODITY", byCode = new Map(entries.map(e => [e.code, e]));
  const depth = (e: Entry, seen = 0): number => (seen < 3 && e.parentCode && byCode.has(e.parentCode) ? 1 + depth(byCode.get(e.parentCode)!, seen + 1) : 0);
  const under = (p: string | null): Entry[] => entries.filter(e => (p === null ? !e.parentCode || !byCode.has(e.parentCode) : e.parentCode === p)).flatMap(e => [e, ...under(e.code)]);
  const w = q.trim().toLowerCase(), all = w || !tree ? entries.filter(e => !w || e.label.toLowerCase().includes(w) || e.code.toLowerCase().includes(w)) : under(null), rows = all.slice(0, PAGE);
  return (
    <section>
      <Head title="Lists" note="The choices people get on forms."><button onClick={() => setUpload(true)} className={secondary}>Upload a list</button><button onClick={() => setOpen("add")} className={primary}>Add to this list</button></Head>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="w-full max-w-xs"><Field label="List"><select value={list} onChange={e => { setOpen(null); setQ(""); router.push(`/dashboard/admin?tab=lists&list=${encodeURIComponent(e.target.value)}`); }} className={field}>{types.map(t => <option key={t.type} value={t.type}>{listLabel(t.type)} ({t.count})</option>)}</select></Field></div>
        <button onClick={() => setOpen("new")} className={`${textButton} pb-2.5`}>Start a new list</button>
      </div>
      <p className="mb-5 mt-2 text-sm text-gray-600">{listUse(list)}{list === "CATEGORY" && <> Commodity codes are <Link href="/dashboard/admin?tab=lists&list=COMMODITY" className={textButton}>a separate list</Link>.</>}</p>
      {open === "new" && <form onSubmit={e => { e.preventDefault(); const t = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, ""); if (t.length > 1) { setOpen("add"); setName(""); router.push(`/dashboard/admin?tab=lists&list=${encodeURIComponent(t)}`); } }} className={`${card} mb-5 p-5`}><Field label="Name of the new list"><input autoFocus value={name} maxLength={40} placeholder="Projects" onChange={e => setName(e.target.value)} className={field} /></Field><p className="mt-2 text-sm text-gray-600">Use letters and numbers. The list is kept once you add something to it.</p><div className="mt-4 flex gap-2.5"><button className={primary}>Continue</button><button type="button" onClick={() => setOpen(null)} className={secondary}>Cancel</button></div></form>}
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add to {listLabel(list).toLowerCase()}</h3><AddEntry key={list} list={list} parents={tree ? under(null).filter(e => depth(e) < 2) : []} onClose={() => setOpen(null)} /></div>}
      {entries.length > 10 && <input type="search" aria-label="Search this list" placeholder="Search this list" value={q} onChange={e => setQ(e.target.value)} className={`${field} !mt-0 mb-3 max-w-sm`} />}
      {rows.length === 0 ? <Empty>{w ? "Nothing matches that." : "This list is empty."}</Empty> : (
        <ul className={`${card} divide-y divide-gray-100`}>{rows.map(e => (
          <li key={e.id} className="px-5 py-3">
            {open === e.id ? <Rename e={e} onClose={() => setOpen(null)} /> : <div className="flex items-center gap-4" style={tree && !w ? { paddingLeft: `${depth(e) * 1.25}rem` } : undefined}><p className="min-w-0 flex-1 break-words text-sm text-gray-900">{e.label}<span className="ml-2 break-all text-gray-500">{e.code}</span></p><button onClick={() => setOpen(e.id)} aria-label={`Change ${e.label}`} className={textButton}>Change</button></div>}
          </li>))}</ul>
      )}
      {all.length > PAGE && <p className="mt-3 text-sm text-gray-600">Showing the first {PAGE} of {all.length}. Search to find the rest.</p>}
      {upload && (tree
        ? <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload commodity codes", description: "Up to three levels. Give each code the code it belongs under. The rows can be in any order.", endpoint: "/api/upload/commodities", templateName: "ocriwa_commodities_template", headers: ["code", "label", "parentCode"], requiredHeaders: ["code", "label"], exampleRows: [["IT-HW", "IT hardware", ""], ["IT-HW-LAP", "Laptops", "IT-HW"], ["IT-HW-LAP-BIZ", "Business laptops", "IT-HW-LAP"]] }} />
        : <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload lists", description: "One entry in each row. The type says which list it goes on, and a type that doesn't exist yet starts a new list.", endpoint: "/api/upload/lookups", templateName: "ocriwa_lists_template", headers: ["type", "code", "label", "sortOrder"], requiredHeaders: ["type", "code", "label"], exampleRows: [["DEPARTMENT", "LEGAL", "Legal and compliance", "9"], ["COST_CENTER", "CC-900", "Research", "10"]] }} />)}
    </section>
  );
}

function AddEntry({ list, parents, onClose }: { list: string; parents: Entry[]; onClose: () => void }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ label: "", code: "", parentCode: "" }), [added, setAdded] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={async e => { e.preventDefault(); setAdded(""); if (await run("add", { url: "/api/admin/lookups", body: { type: list, label: f.label, code: f.code || null, parentCode: f.parentCode || null } })) { setAdded(f.label.trim()); setF({ ...f, label: "", code: "" }); } }}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.label} maxLength={160} onChange={set("label")} className={field} /></Field>
        <Field label="Code (made from the name if you leave it empty)"><input value={f.code} maxLength={60} onChange={set("code")} className={field} /></Field>
        {list === "COMMODITY" && <Field label="Belongs under" wide><select value={f.parentCode} onChange={set("parentCode")} className={field}><option value="">Nothing, it&apos;s a top level</option>{parents.map(p => <option key={p.id} value={p.code}>{p.label} ({p.code})</option>)}</select></Field>}
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap items-center gap-2.5"><button disabled={busy} className={primary}>{busy ? "Adding…" : "Add"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Close</button>{added && !busy && <p role="status" className="text-sm text-good">Added {added}</p>}</div>
    </form>
  );
}

function Rename({ e, onClose }: { e: Entry; onClose: () => void }) {
  const { run, error, busy } = useAction(), [label, setLabel] = useState(e.label), url = `/api/admin/lookups/${e.id}`;
  return (
    <form onSubmit={async x => { x.preventDefault(); if (await run("save", { url, method: "PATCH", body: { label } })) onClose(); }}>
      <Field label={`Name of ${e.code}`}><input autoFocus value={label} maxLength={160} onChange={x => setLabel(x.target.value)} className={field} /></Field>
      <Err>{error}</Err>
      <div className="mt-3 flex flex-wrap items-center gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Save"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button><Confirm label="Remove" question={`Remove "${e.label}" from this list? Past requests keep it.`} yes="Remove" call={{ url, method: "DELETE" }} /></div>
    </form>
  );
}
