"use client";

import { useState, type ReactNode } from "react";
import { BankFields } from "@/components/BankFields";
import { Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { bankCountry, type BankForm } from "@/lib/site-bank";

export type FormSite = { id: string | null; name: string; takesOrders: boolean; shipsGoods: boolean; addressLine1: string; city: string; state: string; postalCode: string; country: string; contactName: string; contactEmail: string; contactPhone: string; taxId: string; getsPaid: boolean; bank: BankForm };
type Row = FormSite & { key: number };
const off = `${field} disabled:bg-gray-50 disabled:text-gray-500`;
const BOXES = [["addressLine1", "Address"], ["city", "City"], ["state", "State or region"], ["postalCode", "Postal code"], ["country", "Country"], ["taxId", "Tax registration, if it has its own"], ["contactName", "Contact for orders"], ["contactEmail", "Their email"], ["contactPhone", "Their phone"]] as const;

/** Part of the onboarding form: the other places they work from. The whole list is saved together. */
export function OnboardingSites({ start, main, edit, own, country, busy, saving, onSave, told }: { start: FormSite[]; main: boolean; edit: boolean; own: boolean; country: string; busy: boolean; saving: boolean; onSave: (sites: FormSite[], mainTakesOrders: boolean) => void; told: ReactNode }) {
  const [rows, setRows] = useState<Row[]>(() => start.map((s, key) => ({ ...s, key }))), [mainOrders, setMain] = useState(main), [open, setOpen] = useState<number | null>(null);
  const set = (key: number, x: Partial<FormSite>) => setRows(rows.map(r => (r.key === key ? { ...r, ...x } : r)));
  const add = () => { const key = Math.max(-1, ...rows.map(r => r.key)) + 1; setRows([...rows, { key, id: null, name: "", takesOrders: true, shipsGoods: true, addressLine1: "", city: "", state: "", postalCode: "", country, contactName: "", contactEmail: "", contactPhone: "", taxId: "", getsPaid: false, bank: {} }]); setOpen(key); };
  return (
    <form onSubmit={e => { e.preventDefault(); setOpen(null); onSave(rows.map(({ key: _key, ...r }) => r), mainOrders); }}>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-gray-200 border-y border-gray-200">
          {rows.map((r, i) => (
            <li key={r.key} className="py-4">
              {open === r.key ? (
                <fieldset disabled={!edit}>
                  <legend className="sr-only">{r.name || `Site ${i + 1}`}</legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="What do you call it?" wide><input required autoFocus value={r.name} maxLength={120} placeholder="Pune plant" onChange={e => set(r.key, { name: e.target.value })} className={`${off} placeholder:text-gray-400`} /></Field>
                    {BOXES.map(([k, l]) => <Field key={k} label={l}><input type={k === "contactEmail" ? "email" : "text"} value={r[k]} onChange={e => set(r.key, { [k]: e.target.value })} className={off} /></Field>)}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-700">{([["takesOrders", "It takes orders"], ["shipsGoods", "Goods ship from it"], ["getsPaid", "It's paid into its own bank account"]] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={r[k]} onChange={e => set(r.key, { [k]: e.target.checked, ...(k === "getsPaid" && e.target.checked && !r.bank.country && { bank: { country: bankCountry(r.country, country) } }) })} className="size-4 accent-brand" />{l}</label>)}</div>
                  {r.getsPaid && <div className="mt-5"><h3 className="mb-3 text-sm font-semibold text-gray-900">Its bank account</h3><BankFields value={r.bank} onChange={bank => set(r.key, { bank })} /></div>}
                </fieldset>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 text-sm"><span className="min-w-0"><span className="block break-words font-medium text-gray-900">{r.name || "No name yet"}</span><span className="block break-words text-gray-500">{[r.city, r.state, r.contactEmail].filter(Boolean).join(" · ") || "Nothing else filled in"}</span></span><button type="button" onClick={() => setOpen(r.key)} className={textButton}>{edit ? "Edit" : "See details"}<span className="sr-only"> {r.name}</span></button></div>
              )}
              {edit && open === r.key && <div className="mt-4 flex gap-5"><button type="button" disabled={!r.name.trim()} onClick={() => setOpen(null)} className={`${textButton} disabled:opacity-50`}>Done</button><button type="button" onClick={() => setRows(rows.filter(x => x.key !== r.key))} className={`${textButton} !text-gray-500`}>Take off the list</button></div>}
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && <label className="mt-4 flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" disabled={!edit} checked={mainOrders} onChange={e => setMain(e.target.checked)} className="mt-0.5 size-4 accent-brand" />{own ? "Our main address takes orders too" : "Their main address takes orders too"}</label>}
      {edit && <div className="mt-4 flex flex-wrap gap-2.5"><button type="button" onClick={add} className={secondary}>{rows.length ? "Add another site" : "Add a site"}</button>{(rows.length > 0 || start.length > 0) && <button disabled={busy} className={primary}>{saving ? "Saving…" : "Save sites"}</button>}</div>}
      {told}
    </form>
  );
}
