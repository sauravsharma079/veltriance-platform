"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Confirm, Empty, Head, Several, Tick, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { QUESTION_TYPES, type QuestionType } from "@/lib/settings-words";

type Asked = "REQUISITION" | "SUPPLIER";
export type Question = { id: string; entity: Asked; name: string; fieldType: QuestionType; required: boolean; active: boolean; options: string[]; categories: string[]; helpText: string | null; conditional: boolean };
const GROUPS: { entity: Asked; title: string; note: string; none: string }[] = [
  { entity: "REQUISITION", title: "On purchase requests", note: "Asked of whoever makes the request.", none: "No extra questions on requests." },
  { entity: "SUPPLIER", title: "On suppliers", note: "Filled in on the supplier's record.", none: "No extra questions about suppliers." },
];

export function Questions({ questions, categories }: { questions: Question[]; categories: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section>
      <Head title="Questions" note="Anything you need to know that the standard forms don't ask."><button onClick={() => setOpen("add")} className={primary}>Add a question</button></Head>
      {open === "add" && <div className={`${card} mb-6 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a question</h3><QuestionForm categories={categories} onClose={() => setOpen(null)} /></div>}
      <div className="space-y-8">
        {GROUPS.map(g => { const rows = questions.filter(q => q.entity === g.entity); return (
          <div key={g.entity}><h3 className="text-base font-semibold text-gray-900">{g.title}</h3><p className="mb-3 mt-0.5 text-sm text-gray-600">{g.note}</p>
            {rows.length === 0 ? <Empty>{g.none}</Empty> : <ul className={`${card} divide-y divide-gray-100`}>{rows.map(q => (
              <li key={q.id} className="px-5 py-4">
                <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{q.name}</span>{!q.active && <TonePill label="Not asked" tone="quiet" />}</p>
                  <p className="mt-0.5 break-words text-sm text-gray-600">{[QUESTION_TYPES[q.fieldType], q.required ? "has to be answered" : "optional", q.categories.length ? `only for ${q.categories.join(", ")}` : "", q.conditional ? "only when its conditions are met" : ""].filter(Boolean).join(", ")}</p></div>
                  <button onClick={() => setOpen(open === q.id ? null : q.id)} aria-expanded={open === q.id} aria-label={`Change ${q.name}`} className={textButton}>{open === q.id ? "Close" : "Change"}</button></div>
                {open === q.id && <div className="mt-4 border-t border-gray-100 pt-1"><QuestionForm q={q} categories={categories} onClose={() => setOpen(null)} /><Actions q={q} /></div>}
              </li>))}</ul>}
          </div>); })}
      </div>
    </section>
  );
}

function Actions({ q }: { q: Question }) {
  const { run, error, busy } = useAction(), url = `/api/admin/custom-fields/${q.id}`;
  return <div className="mt-5 border-t border-gray-100 pt-4"><div className="flex flex-wrap items-center gap-x-6 gap-y-3"><button disabled={busy} onClick={() => run("toggle", { url, method: "PATCH", body: { active: !q.active } })} className={textButton}>{q.active ? "Stop asking" : "Ask it again"}</button><Confirm label="Delete" question={`Delete "${q.name}"? To keep the answers you already have, stop asking it instead.`} yes="Delete" call={{ url, method: "DELETE" }} /></div><Err>{error}</Err></div>;
}

function QuestionForm({ q, categories, onClose }: { q?: Question; categories: string[]; onClose: () => void }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ entity: q?.entity ?? ("REQUISITION" as Asked), name: q?.name ?? "", fieldType: q?.fieldType ?? ("TEXT" as QuestionType), required: q?.required ?? false, options: q?.options.join("\n") ?? "", categories: q?.categories ?? [], helpText: q?.helpText ?? "" });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const body = { name: f.name, required: f.required, helpText: f.helpText, categories: f.entity === "REQUISITION" ? f.categories : [], options: f.fieldType === "DROPDOWN" ? f.options.split("\n").map(s => s.trim()).filter(Boolean) : [] };
    if (await run("save", q ? { url: `/api/admin/custom-fields/${q.id}`, method: "PATCH", body } : { url: "/api/admin/custom-fields", body: { ...body, entity: f.entity, fieldType: f.fieldType } })) onClose();
  }
  return (
    <form onSubmit={save}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Question" wide><input value={f.name} maxLength={160} onChange={e => set("name", e.target.value)} className={field} /></Field>
        {!q && <Field label="Asked on"><select value={f.entity} onChange={e => set("entity", e.target.value as Asked)} className={field}><option value="REQUISITION">Purchase requests</option><option value="SUPPLIER">Suppliers</option></select></Field>}
        {!q && <Field label="Kind of answer"><select value={f.fieldType} onChange={e => set("fieldType", e.target.value as QuestionType)} className={field}>{(Object.keys(QUESTION_TYPES) as QuestionType[]).map(k => <option key={k} value={k}>{QUESTION_TYPES[k]}</option>)}</select></Field>}
        {f.fieldType === "DROPDOWN" && <Field label="Answers to choose from, one on each line" wide><textarea rows={4} value={f.options} onChange={e => set("options", e.target.value)} className={field} /></Field>}
        <Field label="Hint shown under it (optional)" wide><input value={f.helpText} maxLength={300} onChange={e => set("helpText", e.target.value)} className={field} /></Field>
        {f.entity === "REQUISITION" && categories.length > 0 && <div className="sm:col-span-2"><Several label="Only for these categories (leave empty to ask every time)" add="Add a category" all={categories.map(c => ({ id: c, name: c }))} chosen={f.categories} onChange={v => set("categories", v)} /></div>}
        <div className="sm:col-span-2"><Tick checked={f.required} onChange={v => set("required", v)}>It has to be answered</Tick></div>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : q ? "Save" : "Add question"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
