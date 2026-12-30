"use client";

import { useState } from "react";
import { Err, Field, field, primary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

export function WorkspaceForm({ name, reminderDays, escalationDays }: { name: string; reminderDays: number; escalationDays: number }) {
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ name, reminderDays: String(reminderDays), escalationDays: String(escalationDays) }), [saved, setSaved] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setSaved(false); };
  const num = (s: string) => (s.trim() ? Number(s) : null);
  return (
    <form onSubmit={async e => { e.preventDefault(); setSaved(!!(await run("save", { url: "/api/admin/workspace", method: "PATCH", body: { name: f.name, reminderDays: num(f.reminderDays), escalationDays: num(f.escalationDays) } }))); }} className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Workspace name" wide><input value={f.name} maxLength={80} onChange={set("name")} className={field} /></Field>
        <Field label="Remind an approver after (days)"><input inputMode="numeric" value={f.reminderDays} onChange={set("reminderDays")} className={field} /></Field>
        <Field label="Tell their manager after (days)"><input inputMode="numeric" value={f.escalationDays} onChange={set("escalationDays")} className={field} /></Field>
      </div>
      <p className="mt-3 text-sm text-gray-600">The name appears on emails and to your suppliers. If the approver has no manager, your Admins are told.</p>
      <Err>{error}</Err>
      <div className="mt-4 flex items-center gap-4"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Save"}</button>{saved && !busy && <p role="status" className="text-sm text-moss">Saved</p>}</div>
    </form>
  );
}
