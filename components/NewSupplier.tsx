"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Err, Field, field, primary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

export function NewSupplier({ canInvite, countries, categories }: { canInvite: boolean; countries: string[]; categories: string[] }) {
  const router = useRouter();
  const { run, error, busy } = useAction();
  const [f, setF] = useState({ name: "", contactName: "", contactEmail: "", country: "", category: "", businessJustification: "" });
  const [invite, setInvite] = useState(true);
  const [made, setMade] = useState<{ id: string; note: string } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await run("add", { url: "/api/suppliers", body: f });
    if (!r) return;
    const id = (r.supplier as { id: string }).id;
    if (canInvite && invite) {
      const sent = (await run("invite", { url: `/api/suppliers/${id}/onboarding-invite` }))?.invite as { emailed: boolean; emailNote?: string } | undefined;
      // They're on file either way, so don't leave the form up to be sent twice.
      if (!sent?.emailed) return setMade({ id, note: sent?.emailNote ?? "the email couldn't be sent" });
    }
    router.push(`/dashboard/suppliers/${id}`);
  }

  if (made) return <div role="alert" className="mt-6 max-w-2xl rounded-xl border border-amber-300 bg-white p-5 text-sm text-gray-700"><p>{f.name} was added, but the invitation didn&apos;t go out: {made.note}. Open the supplier to check the address and send it again.</p><button onClick={() => router.push(`/dashboard/suppliers/${made.id}`)} className={`mt-4 ${primary}`}>Open {f.name}</button></div>;
  return (
    <form onSubmit={save} className="mt-6 max-w-2xl rounded-xl border border-gray-200 bg-white p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company name" wide><input required maxLength={200} value={f.name} onChange={set("name")} className={field} /></Field>
        <Field label="Contact name"><input value={f.contactName} onChange={set("contactName")} className={field} /></Field>
        <Field label="Contact email"><input required type="email" value={f.contactEmail} onChange={set("contactEmail")} className={field} /></Field>
        <Field label="Country"><select required value={f.country} onChange={set("country")} className={field}><option value="" disabled>Choose a country</option>{countries.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="What they supply"><input required list="supplier-categories" value={f.category} onChange={set("category")} className={field} /><datalist id="supplier-categories">{categories.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Why do we need them?" wide><textarea required rows={3} maxLength={2000} value={f.businessJustification} onChange={set("businessJustification")} className={field} /></Field>
        {canInvite && <label className="flex items-center gap-2.5 text-sm text-gray-700 sm:col-span-2"><input type="checkbox" checked={invite} onChange={e => setInvite(e.target.checked)} className="size-4 accent-brand" />Email them their onboarding link now</label>}
      </div>
      <Err>{error}</Err>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3"><button disabled={busy} className={primary}>{busy ? "Adding…" : canInvite ? "Add supplier" : "Ask for this supplier"}</button>{canInvite && <button type="button" onClick={() => window.dispatchEvent(new Event("veltriance:onboard-supplier"))} className={textButton}>I have their details already, fill them in with the assistant</button>}</div>
    </form>
  );
}
