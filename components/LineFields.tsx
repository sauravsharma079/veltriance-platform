"use client";

import { useId } from "react";
import { Field, field } from "@/components/FormParts";
import { CHARGES, chargeFor, endFrom, periodOf, type Charge } from "@/lib/lines";
import { day } from "@/lib/format";

/** One thing someone needs, as it's typed. Goods and services share a description and a price, and differ in the rest. */
export type LineText = { service: boolean; description: string; fixed: boolean; unit: string; quantity: string; unitPrice: string; startDate: string; endDate: string; scope: string };
export const blankLine = (service = false): LineText => ({ service, description: "", fixed: service, unit: "", quantity: "1", unitPrice: "", startDate: "", endDate: "", scope: "" });

/** The same thing as the other kind, keeping whatever still makes sense. */
export function asKind(l: LineText, service: boolean): LineText {
  if (service === l.service) return l;
  // Something already counted in hours or months stays that way. Otherwise a service usually has one price.
  const timed = !["fixed", "other"].includes(chargeFor(l.fixed, l.unit));
  return service ? { ...l, service, fixed: !timed, ...(!timed && { unit: "", quantity: "1" }) } : { ...l, service, fixed: false, startDate: "", endDate: "", scope: "", ...(timed && { unit: "" }) };
}
/** Why this item can't be used yet, or null. A price can be left out. */
export function lineProblem(l: LineText): string | null {
  if (!l.description.trim()) return l.service ? "Say what the service is" : "Say what you need";
  if (!l.fixed && !(Number(l.quantity) > 0)) return `"${l.description.trim()}" needs a quantity`;
  if (Number(l.unitPrice) < 0) return "Prices can't be below zero";
  if (l.startDate && l.endDate && l.endDate < l.startDate) return `"${l.description.trim()}" finishes before it starts`;
  return null;
}
/** When it finishes, if that wasn't said but follows from the start and the number of weeks or months. */
const endThatFollows = (l: LineText) => (l.service && l.startDate && !l.endDate && !l.fixed ? endFrom(new Date(l.startDate), Number(l.quantity), l.unit) : null);
/** When the work happens, in words, as it will be saved. */
export const linePeriod = (l: LineText) => (l.service ? periodOf({ startDate: l.startDate || null, endDate: endThatFollows(l) ?? (l.endDate || null) }) : null);
export const lineAmount = (l: LineText) => Math.round((l.fixed ? 1 : Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * 100) / 100;
/** The parts of it every request and order takes in the same way. */
export const sentLine = (l: LineText) => ({
  description: l.description.trim(), itemType: l.service ? "SERVICES" as const : "GOODS" as const, pricingType: l.fixed ? "AMOUNT" as const : "QUANTITY" as const, unit: l.fixed ? undefined : l.unit.trim() || undefined,
  quantity: l.fixed ? 1 : Number(l.quantity), unitPrice: Number(l.unitPrice) || 0, ...(l.service && { startDate: l.startDate || undefined, endDate: l.endDate || undefined, scope: l.scope.trim() || undefined }),
});

const ONE: Partial<Record<Charge, string>> = { hours: "hour", days: "day", weeks: "week", months: "month" };
const GOODS_UNITS = ["each", "box", "pack", "pair", "set", "dozen", "kg", "litres", "metres", "licences"];

/** `priced` says a price can't be left out here. */
export function LineFields({ value: l, onChange, units = [], priced, autoFocus, quoted }: { value: LineText; onChange: (l: LineText) => void; /** This workspace's own. */ units?: string[]; priced?: boolean; autoFocus?: boolean; /** Suppliers are asked to quote on it, so they have to know what it includes. */ quoted?: boolean }) {
  const id = useId(), charge = chargeFor(l.fixed, l.unit), one = ONE[charge], optional = priced ? "" : " (optional)";
  const set = (k: keyof LineText) => (e: { target: { value: string } }) => onChange({ ...l, [k]: e.target.value });
  const follows = endThatFollows(l);
  const unit = (label: string) => <Field label={label}><input list={`${id}-units`} value={l.unit} maxLength={50} onChange={set("unit")} className={field} /><datalist id={`${id}-units`}>{[...new Set([...units, ...GOODS_UNITS])].map(u => <option key={u} value={u} />)}</datalist></Field>;
  return (
    <div className="grid grid-cols-2 gap-4">
      <fieldset className="col-span-2">
        <legend className="sr-only">Goods or a service?</legend>
        <div className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5">
          {[false, true].map(s => (
            <label key={String(s)} className={`cursor-pointer rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${l.service === s ? "bg-brand-tint text-brand" : "text-gray-600 hover:text-gray-900"}`}>
              <input type="radio" name={`${id}-kind`} checked={l.service === s} onChange={() => onChange(asKind(l, s))} className="sr-only" />{s ? "Service" : "Goods"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="col-span-2"><Field label={l.service ? "What's the service?" : "What do you need?"}><input autoFocus={autoFocus} value={l.description} maxLength={300} onChange={set("description")} placeholder={l.service ? "Office cleaning" : "Laptop, 16 GB"} className={`${field} placeholder:text-gray-400`} /></Field></div>
      {l.service ? <>
        <div className={l.fixed ? "" : "col-span-2"}><Field label="How is it charged?">
          <select value={charge} onChange={e => { const c = CHARGES.find(x => x.key === e.target.value)!; onChange({ ...l, fixed: c.key === "fixed", unit: c.unit ? c.key : "", quantity: c.key === "fixed" ? "1" : l.fixed ? "" : l.quantity }); }} className={field}>{CHARGES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select>
        </Field></div>
        {!l.fixed && charge === "other" && <div className="col-span-2">{unit("Charged by the")}</div>}
        {!l.fixed && <Field label={one ? `How many ${charge}?` : "Quantity"}><input type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={set("quantity")} className={field} /></Field>}
        <Field label={`${l.fixed ? "Total price" : one ? `Price per ${one}` : "Price each"}${optional}`}><input type="number" inputMode="decimal" min="0" step="any" value={l.unitPrice} onChange={set("unitPrice")} className={field} /></Field>
        <Field label="Starts (optional)"><input type="date" value={l.startDate} onChange={set("startDate")} className={field} /></Field>
        <Field label="Finishes (optional)"><input type="date" min={l.startDate || undefined} value={l.endDate} onChange={set("endDate")} className={field} /></Field>
        {follows && <p className="col-span-2 -mt-2 text-sm text-gray-500">Finishes on {day(follows)} unless you choose another date.</p>}
        <div className="col-span-2"><Field label={`What's included${quoted ? "" : " (optional)"}`}><textarea rows={2} value={l.scope} maxLength={2000} onChange={set("scope")} className={field} /></Field><p className="mt-1 text-sm text-gray-500">{quoted ? "Suppliers quote on exactly this. Say what they should do and what you need at the end." : "The supplier reads this."}</p></div>
      </> : <>
        <Field label="Quantity"><input type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={set("quantity")} className={field} /></Field>
        {unit("Unit (optional)")}
        <div className="col-span-2 sm:col-span-1"><Field label={`Price each${optional}`}><input type="number" inputMode="decimal" min="0" step="any" value={l.unitPrice} onChange={set("unitPrice")} className={field} /></Field></div>
      </>}
    </div>
  );
}
