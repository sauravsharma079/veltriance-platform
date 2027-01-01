"use client";

import { useState } from "react";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";
import { SiteBank, type SitePay } from "@/components/SiteBank";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { ordering, placeText } from "@/lib/supplier-sites";

const TEXT = ["name", "code", "addressLine1", "addressLine2", "city", "state", "postalCode", "country", "contactName", "contactEmail", "contactPhone", "cxmlEndpoint", "paymentTerms", "currency", "taxId"] as const;
type Text = Record<(typeof TEXT)[number], string>;
export type SiteView = Text & { id: string; isMain: boolean; takesOrders: boolean; shipsGoods: boolean; getsPaid: boolean; active: boolean; stoppedReason: string | null; method: string; openOrders: number; used: boolean; /** What was ordered from it. */ spend: { text: string; share: number | null } | null; /** Only for the people who pay. */ pay: SitePay | null };
/** What a site falls back on when it doesn't say. */
type Usual = { email: string; method: string; terms: string; currency: string };
type Form = Text & { takesOrders: boolean; shipsGoods: boolean; getsPaid: boolean; method: string };

const HOW: Record<string, string> = { EMAIL: "email", CXML: "cXML", MANUAL: "hand, outside the platform" };
const empty = (country: string): Form => ({ ...(Object.fromEntries(TEXT.map(k => [k, ""])) as Text), country, takesOrders: true, shipsGoods: true, getsPaid: false, method: "" });
const purpose = (s: { takesOrders: boolean; shipsGoods: boolean; getsPaid: boolean }) => {
  const does = [s.takesOrders && "takes orders", s.shipsGoods && "ships goods", s.getsPaid && "gets paid"].filter((x): x is string => !!x), t = does.length > 1 ? `${does.slice(0, -1).join(", ")} and ${does[does.length - 1]}` : does[0] ?? "";
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${s.takesOrders ? "" : ", but doesn't take orders"}`;
};

/** The places one supplier works from. */
export function SupplierSites({ supplierId, name, sites, usual, country, edit, manage, unplaced }: { supplierId: string; name: string; sites: SiteView[]; usual: Usual; country: string; edit: boolean; manage: boolean; /** What was ordered without a site, before there were any. */ unplaced: string | null }) {
  const [open, setOpen] = useState<string | null>(null), several = sites.length > 1;
  if (!several && !edit) return null;
  return (
    <section id="sites" className="scroll-mt-28">
      <Heading>{several ? `${sites.length} sites` : "Sites"}</Heading>
      <p className="mt-1 text-sm text-gray-600">{several ? "Approval, risk, contracts and blocking cover all of them. Each order goes to one." : `${name} has one location. Add another if you order from, or goods ship from, more than one place.`}</p>
      {several && (
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {sites.map(s => (
            <li key={s.id} className="py-4 text-sm">
              {open === s.id ? <SiteForm supplierId={supplierId} site={s} usual={usual} country={country} manage={manage} done={() => setOpen(null)} /> : <Site supplierId={supplierId} s={s} usual={usual} edit={edit} manage={manage} last={ordering(sites).length === 1 && s.active && s.takesOrders} onEdit={() => setOpen(s.id)} />}
            </li>
          ))}
        </ul>
      )}
      {several && unplaced && <p className="mt-3 text-sm text-gray-600">{unplaced} was ordered without naming a site.</p>}
      {edit && (open === "new" ? <div className="mt-4"><SiteForm supplierId={supplierId} site={null} usual={usual} country={country} manage={manage} done={() => setOpen(null)} /></div> : <button onClick={() => setOpen("new")} className={`mt-4 ${secondary}`}>Add a site</button>)}
    </section>
  );
}

function Site({ supplierId, s, usual, edit, manage, last, onEdit }: { supplierId: string; s: SiteView; usual: Usual; edit: boolean; manage: boolean; last: boolean; onEdit: () => void }) {
  const { run, error, busy } = useAction(), [sure, setSure] = useState(false), url = `/api/suppliers/${supplierId}/sites/${s.id}`;
  const how = s.method && s.method !== usual.method ? `Orders are sent by ${HOW[s.method]}` : null, own = [how, s.paymentTerms, s.currency, s.taxId && `Tax registration ${s.taxId}`].filter(Boolean).join(" · ");
  return (
    <div className={s.active ? "" : "text-gray-500"}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><p className={`break-words font-medium ${s.active ? "text-gray-900" : ""}`}>{s.name}</p>{s.code && <span className="font-mono text-xs text-gray-500">{s.code}</span>}{s.isMain && s.name !== "Main site" && <span className="text-xs text-gray-500">Main site</span>}{!s.active && <TonePill label="Not in use" tone="quiet" />}</div>
      {s.spend && <p className="text-gray-900">{s.spend.text} <span className="text-gray-500">ordered{s.spend.share !== null && `, ${s.spend.share < 1 ? "under 1" : s.spend.share}% of the total`}</span></p>}
      </div>
      <p className="mt-0.5 break-words text-gray-600">{[purpose(s), placeText(s, true)].filter(Boolean).join(" · ")}</p>
      {(s.contactName || s.contactEmail || s.contactPhone) ? <p className="mt-0.5 break-words text-gray-600">{[s.contactName, s.contactEmail, s.contactPhone].filter(Boolean).join(" · ")}</p>
        : s.takesOrders && !s.isMain && <p className="mt-0.5 text-gray-500">Its orders go to the supplier&apos;s main contact.</p>}
      {own && <p className="mt-0.5 break-words text-gray-600">{own}</p>}
      {s.pay && <SiteBank url={`${url}/bank`} name={s.name} pay={s.pay} />}
      {!s.active && s.stoppedReason && <p className="mt-0.5 break-words">Stopped: {s.stoppedReason}</p>}
      {(edit || manage) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
          {edit && <button onClick={onEdit} className={textButton}>Edit<span className="sr-only"> {s.name}</span></button>}
          {manage && s.active && !last && <AskReason link label="Stop using" title={`Stop using ${s.name}?`} note={`Nothing new is ordered from it. Their other sites carry on as before, and you can use it again at any time.${s.openOrders ? ` ${s.openOrders} open order${s.openOrders === 1 ? " stays" : "s stay"} open.` : ""}`} submit="Stop using it" call={{ url, method: "PATCH", body: { active: false } }} />}
          {manage && !s.active && <button disabled={busy} onClick={() => run("use", { url, method: "PATCH", body: { active: true } })} className={textButton}>Use it again</button>}
          {edit && !s.isMain && !s.used && (sure ? <span className="flex gap-3"><button disabled={busy} onClick={() => run("remove", { url, method: "DELETE" })} className={`${textButton} !text-red-700`}>Yes, remove it</button><button onClick={() => setSure(false)} className={textButton}>Keep it</button></span> : <button onClick={() => setSure(true)} className={`${textButton} !text-gray-500`}>Remove<span className="sr-only"> {s.name}</span></button>)}
        </div>
      )}
      <Err>{error}</Err>
    </div>
  );
}

/** Adds or changes one. Only what was changed is sent, so two people editing different things don't undo each other. */
function SiteForm({ supplierId, site, usual, country, manage, done }: { supplierId: string; site: SiteView | null; usual: Usual; country: string; manage: boolean; done: () => void }) {
  const { run, error, busy } = useAction(), start: Form = site ?? empty(country), [f, setF] = useState<Form>(start);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const changed = Object.fromEntries([...TEXT, "takesOrders", "shipsGoods", "getsPaid", "method"].filter(k => !site || f[k as keyof Form] !== start[k as keyof Form]).map(k => [k === "method" ? "poTransmissionMethod" : k, k === "method" ? f.method || null : f[k as keyof Form]]));
  const box = (k: keyof Text, label: string, more: { placeholder?: string; type?: string; wide?: boolean; required?: boolean } = {}) => <Field label={label} wide={more.wide}><input type={more.type ?? "text"} required={more.required} value={f[k]} placeholder={more.placeholder} onChange={set(k)} className={`${field} placeholder:text-gray-400`} /></Field>;
  const same = (v: string) => (v ? `Same as the supplier: ${v}` : ""), told = f.takesOrders && usual.email && f.contactEmail.trim().toLowerCase() !== start.contactEmail.toLowerCase();
  return (
    <form className="rounded-xl border border-brand/25 bg-white p-5" onSubmit={async e => { e.preventDefault(); if (await run("save", { url: `/api/suppliers/${supplierId}/sites${site ? `/${site.id}` : ""}`, method: site ? "PATCH" : "POST", body: changed })) done(); }}>
      <h3 className="text-base font-semibold text-gray-900">{site ? `Edit ${site.name}` : "Add a site"}</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{box("name", "Name", { placeholder: "Pune plant", required: true })}{box("code", "Their code for it (optional)")}</div>
      <fieldset className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-700"><legend className="mb-2 text-sm text-gray-600">What happens here?</legend>{([["takesOrders", "It takes orders"], ["shipsGoods", "Goods ship from it"], ...(manage && !site?.isMain ? [["getsPaid", "It's paid into its own account"] as const] : [])] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={f[k]} onChange={e => setF({ ...f, [k]: e.target.checked })} className="size-4 accent-brand" />{l}</label>)}</fieldset>
      {f.getsPaid !== start.getsPaid && <p className="mt-2 max-w-[62ch] text-sm text-amber-800">{f.getsPaid ? `Its invoices are held until an account is entered and a second person approves it.${f.takesOrders ? "" : " It also gets the bills of their other sites that aren't paid themselves, if it's the only office like this."}` : "From now on its invoices are paid into the supplier's own account."}</p>}
      <h4 className="mt-6 text-sm font-semibold text-gray-900">Address</h4>
      {site?.isMain ? <p className="mt-1 text-sm text-gray-600">{placeText(site, true) || "None on file"}. This is the supplier&apos;s own address, so change it under Edit details.</p>
        : <div className="mt-3 grid gap-4 sm:grid-cols-2">{box("addressLine1", "Address")}{box("addressLine2", "Address, second line")}{box("city", "City")}{box("state", "State or region")}{box("postalCode", "Postal code")}{box("country", "Country")}</div>}
      <h4 className="mt-6 text-sm font-semibold text-gray-900">Who gets its orders</h4>
      <p className="mt-1 text-sm text-gray-600">Anything left empty here and below comes from the supplier.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {box("contactName", "Contact name")}{box("contactEmail", "Email", { type: "email", placeholder: same(usual.email) })}{box("contactPhone", "Phone")}
        <Field label="How orders are sent"><select value={f.method} onChange={set("method")} className={field}><option value="">Same as the supplier: {HOW[usual.method]}</option><option value="EMAIL">Email</option><option value="CXML">cXML, straight to their system</option><option value="MANUAL">Outside the platform</option></select></Field>
        {(f.method === "CXML" || (!f.method && usual.method === "CXML")) && box("cxmlEndpoint", "cXML address", { type: "url", placeholder: "https://", wide: true })}
      </div>
      {!f.method && usual.method === "CXML" && f.contactEmail && <p className="mt-2 text-sm text-amber-800">Orders for this supplier go by cXML, so choose Email above if this site should get them at this address.</p>}
      <h4 className="mt-6 text-sm font-semibold text-gray-900">What&apos;s different here</h4>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">{box("paymentTerms", "Payment terms", { placeholder: same(usual.terms) })}{box("currency", "Currency", { placeholder: same(usual.currency) })}{box("taxId", "Tax registration", { placeholder: "A GST or VAT number for this site" })}</div>
      {told && <p className="mt-4 text-sm text-amber-800">{usual.email}{start.contactEmail && start.contactEmail !== usual.email ? ` and ${start.contactEmail} are` : " is"} told where its orders will go. Whoever has the new address can also sign in to see this site&apos;s orders.</p>}
      <Err>{error}</Err>
      <div className="mt-5 flex gap-2.5"><button disabled={busy || Object.keys(changed).length === 0} className={primary}>{busy ? "Saving…" : site ? "Save" : "Add site"}</button><button type="button" disabled={busy} onClick={done} className={secondary}>Cancel</button></div>
    </form>
  );
}
