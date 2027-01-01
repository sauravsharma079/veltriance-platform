"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Confirm } from "@/components/settings/parts";
import { ReviewersForm, reviewLine, type Team } from "@/components/settings/Who";
import { useAction } from "@/components/useAction";
import type { Reviewers } from "@/lib/code-reviewers";

export type Entry = { id: string; code: string; label: string; parentCode?: string | null; reviewers: Reviewers | null };
const WHAT: Record<string, string> = { COST_CENTER: "cost centre", CATEGORY: "category", DEPARTMENT: "department" };

/** Adds something to a list, or changes it. Without a team, nobody is asked to review it. */
export function EntryForm({ e, list, team, parents = [], onClose }: { e?: Entry; list: string; team: Team | null; parents?: Entry[]; onClose: () => void }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ label: e?.label ?? "", code: e?.code ?? "", parentCode: "" }), [who, setWho] = useState<Reviewers | null>(e?.reviewers ?? null), [added, setAdded] = useState("");
  const set = (k: keyof typeof f) => (x: { target: { value: string } }) => setF({ ...f, [k]: x.target.value });
  async function save(x: { preventDefault: () => void }) {
    x.preventDefault(); setAdded("");
    if (e) { if (await run("save", { url: `/api/admin/lookups/${e.id}`, method: "PATCH", body: { label: f.label, code: f.code, ...(team && { reviewers: who }) } })) onClose(); return; }
    if (await run("add", { url: "/api/admin/lookups", body: { type: list, label: f.label, code: f.code || null, parentCode: f.parentCode || null, ...(team && { reviewers: who }) } })) { setAdded(f.label.trim()); setF({ ...f, label: "", code: "" }); setWho(null); }
  }
  return (
    <form onSubmit={save}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input autoFocus={!!e} value={f.label} maxLength={160} onChange={set("label")} className={field} /></Field>
        <Field label={e ? "Code" : "Code (made from the name if you leave it empty)"}><input value={f.code} maxLength={60} onChange={set("code")} className={field} /></Field>
        {!e && list === "COMMODITY" && <Field label="Belongs under" wide><select value={f.parentCode} onChange={set("parentCode")} className={field}><option value="">Nothing, it&apos;s a top level</option>{parents.map(p => <option key={p.id} value={p.code}>{p.label} ({p.code})</option>)}</select></Field>}
      </div>
      {e && f.code.trim().toUpperCase() !== e.code && <p className="mt-2 text-sm text-gray-600">What&apos;s already booked with {e.code} keeps that code. New requests use the new one.</p>}
      {team && <div className="mt-4"><ReviewersForm {...team} value={who} onChange={setWho} what={WHAT[list] ?? "code"} /></div>}
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap items-center gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : e ? "Save" : "Add"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>{e ? "Cancel" : "Close"}</button>{added && !busy && <p role="status" className="text-sm text-good">Added {added}</p>}</div>
    </form>
  );
}

/** One line of a list, with what can be done to it in plain sight. */
export function EntryRow({ e, list, team, open, onOpen, indent = 0 }: { e: Entry; list: string; team: Team | null; open: boolean; onOpen: (on: boolean) => void; indent?: number }) {
  const review = team && reviewLine(e.reviewers, team);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2" style={indent ? { paddingLeft: `${indent * 1.25}rem` } : undefined}>
        <p className="min-w-0 flex-1 basis-48 break-words text-sm text-gray-900">{e.label}<span className="ml-2 break-all text-gray-500">{e.code}</span>{review && <span className="block text-gray-600">{review}</span>}</p>
        <button onClick={() => onOpen(!open)} aria-expanded={open} aria-label={`Edit ${e.label}`} className={textButton}>{open ? "Close" : "Edit"}</button>
        <Confirm label="Delete" about={e.label} question={`Delete "${e.label}"? Past requests keep it.`} yes="Delete" call={{ url: `/api/admin/lookups/${e.id}`, method: "DELETE" }} />
      </div>
      {open && <div className="mt-3 border-t border-gray-100 pt-1"><EntryForm e={e} list={list} team={team} onClose={() => onOpen(false)} /></div>}
    </>
  );
}
