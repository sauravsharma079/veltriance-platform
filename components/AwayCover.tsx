"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

type Props = {
  /** The cover in place now. The name is missing if that person can no longer approve. */
  now: { name: string | null; until: string } | null;
  people: { id: string; name: string }[];
  first: string; last: string;
};
const url = "/api/user/delegation";

/** Naming someone who can decide this person's approvals while they're away. */
export function AwayCover({ now, people, first, last }: Props) {
  const { run, error, setError, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [delegateId, setDelegate] = useState(""), [until, setUntil] = useState("");

  if (now) return (
    <>
      <p className="mt-2 text-sm text-gray-700">{now.name ? <><span className="font-medium text-gray-900">{now.name}</span> can decide your approvals until the end of {now.until}.</> : <>The person covering for you until {now.until} can no longer approve. End this and choose someone else.</>}</p>
      <Err>{error}</Err>
      <button type="button" disabled={busy} onClick={() => run("end", { url, method: "PUT", body: { delegateId: null, until: null } })} className={`mt-3 ${secondary}`}>{busy ? "Ending…" : "End cover now"}</button>
    </>
  );
  if (people.length === 0) return <p className="mt-2 text-sm text-gray-600">Nobody else here can approve yet, so there&apos;s no one to cover for you.</p>;
  if (!open) return (
    <>
      <p className="mt-2 text-sm text-gray-600">Choose someone to decide your approvals, so nothing waits for you to get back.</p>
      <button type="button" onClick={() => setOpen(true)} className={`mt-3 ${secondary}`}>Choose cover</button>
    </>
  );
  const save = async () => {
    if (!delegateId || !until) return setError(delegateId ? "Choose your last day away" : "Choose who covers for you");
    if (await run("save", { url, method: "PUT", body: { delegateId, until } })) { setOpen(false); setDelegate(""); setUntil(""); }
  };
  return (
    <div className="mt-3 space-y-3">
      <Field label="Who covers for you"><select autoFocus value={delegateId} onChange={e => setDelegate(e.target.value)} className={field}><option value="">Choose a colleague</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="Last day away"><input type="date" min={first} max={last} value={until} onChange={e => setUntil(e.target.value)} className={field} /></Field>
      <p className="text-sm text-gray-500">It starts now. They&apos;re emailed your approvals, and each decision is recorded as made for you.</p>
      <Err>{error}</Err>
      <div className="flex flex-wrap gap-2.5"><button type="button" disabled={busy} onClick={save} className={primary}>{busy ? "Saving…" : "Save"}</button><button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </div>
  );
}
