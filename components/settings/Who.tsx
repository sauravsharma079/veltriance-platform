"use client";

import { Several } from "@/components/settings/parts";
import { REVIEW_KEYS, REVIEWS, type Named, type Reviewers } from "@/lib/code-reviewers";

export type Person = { id: string; name: string; here: boolean };
export type Group = { id: string; name: string; description: string | null; people: string[] };
export type Team = { people: Person[]; groups: Group[] };

/** People and approval groups in one list, because whoever fills this in thinks of "who", not of which kind it is. */
export function Who({ label, people, groups, users, groupIds, onChange, add = "Add a person or group" }: Team & { label: string; users: string[]; groupIds: string[]; onChange: (users: string[], groupIds: string[]) => void; add?: string }) {
  const all = [...groups.map(g => ({ id: `g:${g.id}`, name: `${g.name} (group of ${g.people.length})` })), ...people.filter(p => p.here).map(p => ({ id: `u:${p.id}`, name: p.name }))];
  const split = (v: string[], kind: string) => v.filter(x => x.startsWith(kind)).map(x => x.slice(2));
  return <Several label={label} add={add} all={all} chosen={[...groupIds.map(id => `g:${id}`), ...users.map(id => `u:${id}`)]} onChange={v => onChange(split(v, "u:"), split(v, "g:"))} />;
}

/** "Finance approval by Dana, Legal review by Legal team", for a row in a list. */
export function reviewLine(r: Reviewers | null, t: Team): string {
  const name = (n: Named) => [...n.groups.map(id => t.groups.find(g => g.id === id)?.name), ...n.users.map(id => t.people.find(p => p.id === id)?.name)].filter(Boolean).join(", ");
  return REVIEW_KEYS.flatMap(k => { const n = r?.[k], who = n && name(n); return who ? [`${REVIEWS[k].step} by ${who}`] : []; }).join(". ");
}

/** Who has to review spending on this code. */
export function ReviewersForm({ value, onChange, what, ...team }: Team & { value: Reviewers | null; onChange: (r: Reviewers) => void; what: string }) {
  return (
    <fieldset className="rounded-lg border border-gray-200 p-4">
      <legend className="px-1 text-sm font-medium text-gray-900">Who reviews it (optional)</legend>
      <p className="mb-3 text-sm text-gray-600">Anyone named here is asked to approve requests that use this {what}, after the approvals in your rules. One of them is enough for each review.</p>
      <div className="grid gap-4 sm:grid-cols-3">{REVIEW_KEYS.map(k => <Who key={k} {...team} label={REVIEWS[k].label} add="Add someone" users={value?.[k]?.users ?? []} groupIds={value?.[k]?.groups ?? []} onChange={(users, groups) => onChange({ ...value, [k]: { users, groups } })} />)}</div>
    </fieldset>
  );
}
