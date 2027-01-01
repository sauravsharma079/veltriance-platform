"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Err, Field, field, primary } from "@/components/FormParts";
import { CURRENCIES } from "@/lib/currencies";
import { request } from "@/lib/request";

type Profile = { department: string; jobTitle: string; employeeId: string; businessUnit: string; country: string; currency: string };

export function ProfileForm({ departments, now }: { departments: string[]; now: Profile }) {
  const router = useRouter();
  const [form, setForm] = useState(now), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const set = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [k]: e.target.value }));
  async function save() {
    setBusy(true); setError(null);
    const res = await request("/api/user/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, onboardingComplete: true }) });
    if (!res.ok) { setBusy(false); return setError((await res.json()).error); }
    router.push("/home");
    router.refresh();
  }
  const list = [...new Set([...(form.department ? [form.department] : []), ...departments])];
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }} className="mt-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Department">{departments.length ? <select required value={form.department} onChange={set("department")} className={field}><option value="">Choose one</option>{list.map(d => <option key={d}>{d}</option>)}</select> : <input required maxLength={120} value={form.department} onChange={set("department")} className={field} />}</Field>
        <Field label="Job title (optional)"><input maxLength={120} value={form.jobTitle} onChange={set("jobTitle")} className={field} /></Field>
        <Field label="Employee ID (optional)"><input maxLength={60} value={form.employeeId} onChange={set("employeeId")} className={field} /></Field>
        <Field label="Business unit (optional)"><input maxLength={120} value={form.businessUnit} onChange={set("businessUnit")} className={field} /></Field>
        <Field label="Country (optional)"><input maxLength={80} autoComplete="country-name" value={form.country} onChange={set("country")} className={field} /></Field>
        <Field label="Currency you mostly buy in"><select value={form.currency} onChange={set("currency")} className={field}>{[...new Set([form.currency, ...CURRENCIES])].map(c => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <Err>{error}</Err>
      <button disabled={busy} className={`${primary} mt-6`}>{busy ? "Saving…" : "Continue"}</button>
    </form>
  );
}
