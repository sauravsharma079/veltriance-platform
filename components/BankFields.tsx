"use client";

import { Field, field } from "@/components/FormParts";
import { requirementsFor, SUPPORTED_COUNTRIES } from "@/lib/onboarding-requirements";
import type { BankForm } from "@/lib/site-bank";

const off = `${field} disabled:bg-gray-50 disabled:text-gray-500`;

/** One bank account, asked for the way accounts are written in the bank's own country. */
export function BankFields({ value, onChange }: { value: BankForm; onChange: (v: BankForm) => void }) {
  const set = (k: string) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Country the bank is in"><select value={value.country ?? "Other"} onChange={set("country")} className={off}>{SUPPORTED_COUNTRIES.map(c => <option key={c} value={c}>{c === "Other" ? "Somewhere else" : c}</option>)}</select></Field>
      <Field label="Account holder's name"><input value={value.holder ?? ""} maxLength={200} autoComplete="off" onChange={set("holder")} className={off} /></Field>
      {requirementsFor(value.country).bankFields.map(f => <Field key={f.key} label={f.label}><input value={value[f.key] ?? ""} maxLength={100} autoComplete="off" placeholder={f.placeholder} onChange={set(f.key)} className={`${off} placeholder:text-gray-400`} /></Field>)}
    </div>
  );
}

export const BankLines = ({ lines }: { lines: [string, string][] }) => <dl className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-2">{lines.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-gray-500">{k}</dt><dd className={`mt-0.5 break-all text-gray-900 ${/\d{4}/.test(v) ? "font-mono tracking-wide" : ""}`}>{v}</dd></div>)}</dl>;
