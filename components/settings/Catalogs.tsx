"use client";

import { useState } from "react";
import Link from "next/link";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import CsvUploadModal from "@/components/CsvUploadModal";
import { Confirm, Empty, Head, card } from "@/components/settings/parts";
import { TonePill } from "@/components/StatusPill";
import { useAction } from "@/components/useAction";
import { money } from "@/lib/format";
import type { SiteChoice } from "@/lib/supplier-sites";
import { withSite } from "@/lib/supplier-sites";

const CONNECTION = { punchoutUrl: "", cxmlFromIdentity: "", cxmlToIdentity: "", cxmlSharedSecret: "", cxmlFromDomain: "", cxmlToDomain: "", cxmlSenderDomain: "", cxmlSenderIdentity: "" };
type Connection = typeof CONNECTION;
export type Item = { id: string; sku: string; name: string; description: string | null; unitPrice: number; currency: string; category: string | null; itemType: "GOODS" | "SERVICES"; supplierId: string | null; supplier: string | null; siteId: string | null; site: string | null; /** Why it can't be ordered now, though it's offered. */ stopped: string | null; unit: string | null; leadDays: number | null; active: boolean };
export type CatalogRow = { id: string; name: string; type: "HOSTED" | "PUNCHOUT"; active: boolean; description: string | null; supplierId: string | null; supplier: string | null; siteId: string | null; site: string | null; stopped: string | null; items: number; connection: Partial<Record<keyof Connection, string | null>>; hasSecret: boolean };
type Choices = { suppliers: { id: string; name: string }[]; /** Suppliers with more than one site to order from. */ sites: Record<string, SiteChoice>; categories: string[]; units: { code: string; label: string }[]; currency: string };

export function Catalogs({ catalogs, opened, items, ...choices }: { catalogs: CatalogRow[]; opened: string | null; items: Item[] } & Choices) {
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <Head title="Catalogs" note="Things people can order without a quote. Keep the items here, or send people to the supplier's own shop."><button onClick={() => setAdding(true)} className={primary}>Add a catalog</button></Head>
      {adding && <div className={`${card} mb-5 p-5`}><h3 className="text-base font-semibold text-gray-900">Add a catalog</h3><CatalogForm suppliers={choices.suppliers} sites={choices.sites} onClose={() => setAdding(false)} /></div>}
      {catalogs.length === 0 ? <Empty>No catalogs yet.</Empty> : <ul className={`${card} divide-y divide-gray-100`}>{catalogs.map(c => (
        <li key={c.id} className="px-5 py-4">
          <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900"><span className="break-words">{c.name}</span>{!c.active ? <TonePill label="Not offered" tone="quiet" /> : c.stopped && <TonePill label="Can't be ordered now" tone="waiting" />}</p><p className="mt-0.5 break-words text-sm text-gray-600">{[c.type === "HOSTED" ? `${c.items} ${c.items === 1 ? "item" : "items"}` : "Supplier's own shop", c.supplier && withSite(c.supplier, c.site ? { name: c.site } : null)].filter(Boolean).join(", ")}{c.active && c.stopped && `. ${c.stopped}.`}</p></div>
            <Link scroll={false} href={`/dashboard/admin?tab=catalogs${opened === c.id ? "" : `&catalog=${c.id}`}`} aria-label={`${opened === c.id ? "Close" : "Open"} ${c.name}`} className={textButton}>{opened === c.id ? "Close" : "Open"}</Link></div>
          {opened === c.id && <CatalogDetail c={c} items={items} {...choices} />}
        </li>))}</ul>}
    </section>
  );
}

function CatalogDetail({ c, items, ...choices }: { c: CatalogRow; items: Item[] } & Choices) {
  const { run, error, busy } = useAction(), url = `/api/catalogs/${c.id}`;
  const [open, setOpen] = useState<string | null>(null), [upload, setUpload] = useState(false), [q, setQ] = useState("");
  const w = q.trim().toLowerCase(), rows = items.filter(i => !w || [i.name, i.sku, i.supplier].some(x => x?.toLowerCase().includes(w)));
  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      {c.type === "HOSTED" && <>
        <div className="flex flex-wrap items-center gap-2.5"><button onClick={() => setOpen("add")} className={secondary}>Add an item</button><button onClick={() => setUpload(true)} className={secondary}>Upload items</button>{items.length > 10 && <input type="search" aria-label="Search items" placeholder="Search items" value={q} onChange={e => setQ(e.target.value)} className={`${field} !mt-0 max-w-xs flex-1`} />}</div>
        {open === "add" && <div className="mt-4 rounded-lg border border-gray-200 p-4"><ItemForm catalog={c.id} {...choices} onClose={() => setOpen(null)} /></div>}
        {rows.length > 0 && <ul className="mt-4 divide-y divide-gray-100 border-t border-gray-100">{rows.map(i => (
          <li key={i.id} className="py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><p className="min-w-0 flex-1 basis-52 break-words text-sm text-gray-900">{i.name}{!i.active ? <span className="ml-2"><TonePill label="Not offered" tone="quiet" /></span> : i.stopped && <span className="ml-2"><TonePill label="Can't be ordered now" tone="waiting" /></span>}<span className="block text-gray-600">{[i.sku, i.supplier && withSite(i.supplier, i.site ? { name: i.site } : null)].filter(Boolean).join(", ")}{i.active && i.stopped && `. ${i.stopped}.`}</span></p><p className="text-sm text-gray-900">{money(i.unitPrice, i.currency)}{i.unit && ` / ${i.unit}`}</p><button onClick={() => setOpen(open === i.id ? null : i.id)} aria-expanded={open === i.id} aria-label={`Change ${i.name}`} className={textButton}>{open === i.id ? "Close" : "Change"}</button></div>
            {open === i.id && <div className="mt-3 rounded-lg border border-gray-200 p-4"><ItemForm catalog={c.id} item={i} {...choices} onClose={() => setOpen(null)} /><div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4"><button disabled={busy} onClick={() => run("item", { url: `${url}/items/${i.id}`, method: "PATCH", body: { active: !i.active } })} className={textButton}>{i.active ? "Stop offering it" : "Offer it again"}</button><Confirm label="Delete" question={`Delete "${i.name}"? Past requests keep it.`} yes="Delete" call={{ url: `${url}/items/${i.id}`, method: "DELETE" }} /></div></div>}
          </li>))}</ul>}
        {items.length === 0 && open !== "add" && <p className="mt-4 text-sm text-gray-600">Nothing in it yet.</p>}
        {c.items > items.length && <p className="mt-3 text-sm text-gray-600">Showing the first {items.length} of {c.items} items.</p>}
      </>}
      {open === "edit" && <CatalogForm c={c} suppliers={choices.suppliers} sites={choices.sites} onClose={() => setOpen(null)} />}
      <Err>{error}</Err>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
        {open !== "edit" && <button onClick={() => setOpen("edit")} className={textButton}>{c.type === "HOSTED" ? "Change its name" : "Change the connection"}</button>}
        <button disabled={busy} onClick={() => run("toggle", { url, method: "PATCH", body: { status: c.active ? "INACTIVE" : "ACTIVE" } })} className={textButton}>{c.active ? "Stop offering it" : "Offer it again"}</button>
        <Confirm label="Delete" question={`Delete "${c.name}"${c.items ? ` and its ${c.items} ${c.items === 1 ? "item" : "items"}` : ""}? Past requests keep what they ordered.`} yes="Delete" call={{ url, method: "DELETE" }} />
      </div>
      {upload && <CsvUploadModal onClose={() => setUpload(false)} config={{ title: "Upload items", description: `Adds items to ${c.name}. An item with an SKU that's already there is updated. Suppliers have to exist already. The site is only for an item that comes from one of its supplier's sites.`, endpoint: "/api/upload/catalog-items", extraBody: { catalogId: c.id }, templateName: "ocriwa_catalog_items_template", headers: ["sku", "name", "unitPrice", "currency", "category", "itemType", "supplier", "site", "unit", "leadDays", "description"], requiredHeaders: ["name", "unitPrice", "category", "supplier", "unit", "leadDays"], exampleRows: [["LAP-14", "14-inch laptop", "82000", choices.currency, choices.categories[0] ?? "IT hardware", "GOODS", choices.suppliers[0]?.name ?? "Your supplier", "", "EA", "7", "16 GB memory"]] }} />}
    </div>
  );
}

/** Ties something to one of its supplier's sites. Only there when they have several, or it's tied to one already. */
function SiteField({ choice, value, now, onChange }: { choice?: SiteChoice; value: string; /** The one it has, which may have been stopped since. */ now: { id: string; name: string } | null; onChange: (id: string) => void }) {
  const open = choice?.sites ?? [], gone = now && !open.some(s => s.id === now.id) ? now : null;
  if (open.length === 0 && !gone) return null;
  return <Field label="Which of their sites it comes from"><select value={value} onChange={e => onChange(e.target.value)} className={field}><option value="">Whichever suits the delivery</option>{gone && <option value={gone.id}>{gone.name}, not ordered from now</option>}{open.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>;
}

const EXTRA: { k: keyof Connection; label: string }[] = [{ k: "cxmlFromDomain", label: "Your ID type" }, { k: "cxmlToDomain", label: "Supplier's ID type" }, { k: "cxmlSenderIdentity", label: "Sender ID, if not your own" }, { k: "cxmlSenderDomain", label: "Sender ID type" }];
function CatalogForm({ c, suppliers, sites, onClose }: { c?: CatalogRow; suppliers: Choices["suppliers"]; sites: Choices["sites"]; onClose: () => void }) {
  const { run, error, busy } = useAction();
  const [type, setType] = useState(c?.type ?? "HOSTED"), [f, setF] = useState({ name: c?.name ?? "", description: c?.description ?? "", supplierId: c?.supplierId ?? "", siteId: c?.siteId ?? "", ...CONNECTION, ...Object.fromEntries(Object.entries(c?.connection ?? {}).map(([k, v]) => [k, v ?? ""])) }), [more, setMore] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), shop = type === "PUNCHOUT";
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const { supplierId, siteId, name, description, ...connection } = f, body = { name, description, ...(shop && { ...connection, siteId: siteId || null }) };
    if (await run("save", c ? { url: `/api/catalogs/${c.id}`, method: "PATCH", body } : { url: "/api/catalogs", body: { ...body, type, supplierId: supplierId || undefined } })) onClose();
  }
  return (
    <form onSubmit={save}>
      {!c && <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-900"><legend className="sr-only">Kind of catalog</legend>{(["HOSTED", "PUNCHOUT"] as const).map(t => <label key={t} className="flex cursor-pointer items-center gap-2"><input type="radio" checked={type === t} onChange={() => setType(t)} className="accent-brand" />{t === "HOSTED" ? "Items kept here" : "The supplier's own shop (punch-out)"}</label>)}</fieldset>}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} maxLength={120} onChange={set("name")} className={field} /></Field>
        <Field label={shop ? "What it's for (optional)" : "What it's for"}><input value={f.description} maxLength={300} onChange={set("description")} className={field} /></Field>
        {shop && <>
          {!c && <Field label="Supplier"><select value={f.supplierId} onChange={e => setF({ ...f, supplierId: e.target.value, siteId: "" })} className={field}><option value="">Choose one</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
          <SiteField choice={sites[f.supplierId]} value={f.siteId} now={c?.siteId ? { id: c.siteId, name: c.site ?? "" } : null} onChange={siteId => setF({ ...f, siteId })} />
          <Field label="Shop address"><input type="url" value={f.punchoutUrl} placeholder="https://" onChange={set("punchoutUrl")} className={field} /></Field>
          <Field label="Your ID with the supplier"><input value={f.cxmlFromIdentity} onChange={set("cxmlFromIdentity")} className={field} /></Field>
          <Field label="Supplier's ID"><input value={f.cxmlToIdentity} onChange={set("cxmlToIdentity")} className={field} /></Field>
          <Field label={c?.hasSecret ? "Shared secret (leave empty to keep it)" : "Shared secret"}><input type="password" autoComplete="new-password" value={f.cxmlSharedSecret} onChange={set("cxmlSharedSecret")} className={field} /></Field>
          {more && EXTRA.map(x => <Field key={x.k} label={x.label}><input value={f[x.k]} placeholder={x.label.endsWith("type") ? "NetworkId" : ""} onChange={set(x.k)} className={field} /></Field>)}
        </>}
      </div>
      {shop && <p className="mt-3 text-sm text-gray-600">Your supplier gives you these details. {!more && <button type="button" onClick={() => setMore(true)} className={textButton}>More settings</button>}</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : c ? "Save" : "Add catalog"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}

function ItemForm({ catalog, item, suppliers, sites, categories, units, currency, onClose }: { catalog: string; item?: Item; onClose: () => void } & Choices) {
  const { run, error, setError, busy } = useAction();
  const [f, setF] = useState({ sku: item?.sku ?? "", name: item?.name ?? "", description: item?.description ?? "", unitPrice: item ? String(item.unitPrice) : "", currency: item?.currency ?? currency, category: item?.category ?? "", itemType: item?.itemType ?? "GOODS", supplierId: item?.supplierId ?? "", siteId: item?.siteId ?? "", unit: item?.unit ?? "EA", leadDays: item?.leadDays?.toString() ?? "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const sup = item?.supplierId && !suppliers.some(s => s.id === item.supplierId) ? [{ id: item.supplierId, name: item.supplier ?? "Current supplier" }, ...suppliers] : suppliers, cats = [...new Set([...(item?.category ? [item.category] : []), ...categories])];
  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    // An empty box would otherwise be saved as zero.
    const price = Number(f.unitPrice.replace(/[,\s]/g, "")), days = Number(f.leadDays);
    if (!f.sku.trim() || !f.name.trim()) return setError("Give the item a name and an SKU");
    if (!f.unitPrice.trim() || !Number.isFinite(price) || price < 0) return setError("The price has to be a number");
    if (!f.leadDays.trim() || !Number.isInteger(days) || days < 0) return setError("Say how many days delivery takes, as a whole number");
    if (!f.category) return setError("Choose a category");
    if (!f.supplierId) return setError("Choose a supplier");
    const { sku, itemType, ...rest } = f, body = { ...rest, siteId: f.siteId || null, currency: f.currency.trim().toUpperCase(), unitPrice: price, leadDays: days };
    if (await run("save", item ? { url: `/api/catalogs/${catalog}/items/${item.id}`, method: "PATCH", body } : { url: `/api/catalogs/${catalog}/items`, body: { ...body, sku: sku.trim(), itemType } })) onClose();
  }
  return (
    <form onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} maxLength={200} onChange={set("name")} className={field} /></Field>
        {!item && <Field label="SKU, the supplier's number for it"><input value={f.sku} maxLength={80} onChange={set("sku")} className={field} /></Field>}
        <Field label="Price each"><input inputMode="decimal" value={f.unitPrice} onChange={set("unitPrice")} className={field} /></Field><Field label="Currency"><input value={f.currency} maxLength={3} onChange={set("currency")} className={`${field} uppercase`} /></Field>
        <Field label="Unit"><select value={f.unit} onChange={set("unit")} className={field}>{(units.some(u => u.code === f.unit) ? units : [{ code: f.unit, label: f.unit }, ...units]).map(u => <option key={u.code} value={u.code}>{u.label}</option>)}</select></Field>
        <Field label="Days to deliver"><input inputMode="numeric" value={f.leadDays} onChange={set("leadDays")} className={field} /></Field>
        <Field label="Category"><select value={f.category} onChange={set("category")} className={field}><option value="">Choose one</option>{cats.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Supplier"><select value={f.supplierId} onChange={e => setF({ ...f, supplierId: e.target.value, siteId: e.target.value === item?.supplierId ? item.siteId ?? "" : "" })} className={field}><option value="">Choose one</option>{sup.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <SiteField choice={sites[f.supplierId]} value={f.siteId} now={item?.siteId && item.supplierId === f.supplierId ? { id: item.siteId, name: item.site ?? "" } : null} onChange={siteId => setF({ ...f, siteId })} />
        {!item && <Field label="Goods or a service"><select value={f.itemType} onChange={set("itemType")} className={field}><option value="GOODS">Goods</option><option value="SERVICES">A service</option></select></Field>}
        <Field label="Description (optional)" wide><input value={f.description} maxLength={500} onChange={set("description")} className={field} /></Field>
      </div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : item ? "Save" : "Add item"}</button><button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancel</button></div>
    </form>
  );
}
