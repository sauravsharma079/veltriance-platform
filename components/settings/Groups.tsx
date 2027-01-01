"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { Confirm, Empty, Head, Several, card } from "@/components/settings/parts";
import type { Group, Person } from "@/components/settings/Who";
import { useAction } from "@/components/useAction";

export function Groups({ groups, people }: { groups: (Group & { usedBy: number })[]; people: Person[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section>
      <Head title="Approval groups" note="People who approve together, such as Legal or the finance team. Name a group in an approval rule or on an account code, and its people are asked. Change who's in it here and every rule follows."><button onClick={() => setOpen("add")} className={primary}>Add a group</button></Head>
      {open === "add" && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a group</h3><GroupForm people={people} onClose={() => setOpen(null)} /></div>}
      {groups.length === 0 ? <Empty>No groups yet. You can still name people one by one in approval rules.</Empty> : (
        <ul className={`${card} divide-y divide-gray-100`}>{groups.map(g => {
          const here = g.people.filter(id => people.find(p => p.id === id)?.here), names = here.map(id => people.find(p => p.id === id)!.name);
          return (
            <li key={g.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
                <div className="min-w-0 flex-1 basis-64"><p className="break-words text-sm font-medium text-gray-900">{g.name}</p>{g.description && <p className="mt-0.5 break-words text-sm text-gray-600">{g.description}</p>}<p className="mt-0.5 break-words text-sm text-gray-600">{names.slice(0, 6).join(", ")}{names.length > 6 && ` and ${names.length - 6} more`}</p><p className="mt-0.5 text-sm text-gray-500">{g.usedBy === 0 ? "Not used yet" : `Used in ${g.usedBy} ${g.usedBy === 1 ? "place" : "places"}`}</p></div>
                <button onClick={() => setOpen(open === g.id ? null : g.id)} aria-expanded={open === g.id} aria-label={`Edit ${g.name}`} className={textButton}>{open === g.id ? "Close" : "Edit"}</button>
                <Confirm label="Delete" about={g.name} question={`Delete "${g.name}"? The people in it stay.`} yes="Delete" call={{ url: `/api/admin/approval-groups/${g.id}`, method: "DELETE" }} />
              </div>
              {here.length === 0 && <div className="mt-3"><Warn as="p">Nobody in this group has access any more, so what&apos;s sent to it goes to whoever handles that kind of step.</Warn></div>}
              {open === g.id && <div className="mt-4 border-t border-gray-100 pt-1"><GroupForm group={g} people={people} onClose={() => setOpen(null)} /></div>}
            </li>
          );
        })}</ul>
      )}
    </section>
  );
}

function GroupForm({ group, people, onClose }: { group?: Group; people: Person[]; onClose: () => void }) {
  const { run, error, busy } = useAction(), here = people.filter(p => p.here);
  const [name, setName] = useState(group?.name ?? ""), [description, setDescription] = useState(group?.description ?? ""), [userIds, setUsers] = useState((group?.people ?? []).filter(id => here.some(p => p.id === id)));
  return (
    <form onSubmit={async e => { e.preventDefault(); if (await run("save", { url: `/api/admin/approval-groups${group ? `/${group.id}` : ""}`, method: group ? "PATCH" : "POST", body: { name, description, userIds } })) onClose(); }}>
      <div className="mt-3 grid gap-4 sm:grid-cols-2"><Field label="Name"><input value={name} maxLength={80} placeholder="Legal" onChange={e => setName(e.target.value)} className={field} /></Field><Field label="What it's for (optional)"><input value={description} maxLength={300} onChange={e => setDescription(e.target.value)} className={field} /></Field></div>
      <div className="mt-4"><Several label="People" add="Add a person" all={here} chosen={userIds} onChange={setUsers} /></div>
      <Err>{error}</Err>
      <div className="mt-4 flex flex-wrap gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : group ? "Save" : "Add group"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
