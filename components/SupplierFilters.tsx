"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SlidersHorizontal, X } from "lucide-react";

export type Filter = { key: string; label: string; value: string; options: { value: string; label: string }[] };
const box = "h-9 rounded-lg border border-gray-300 bg-white px-2.5 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand";

/** The row above the table. Every choice is in the page's address, so a view can be bookmarked or sent to someone. */
export function SupplierFilters({ path, keep, search, status, filters }: { path: string; keep: Record<string, string>; search: string; status: Filter; filters: Filter[] }) {
  const router = useRouter(), on = filters.filter(f => f.value);
  const [open, setOpen] = useState(false);
  const go = (change: Record<string, string>) => {
    const all = { ...keep, [status.key]: status.value, ...Object.fromEntries(filters.map(f => [f.key, f.value])), q: search, ...change };
    const p = new URLSearchParams(Object.entries(all).filter(([, v]) => v)).toString();
    router.push(`${path}${p ? `?${p}` : ""}`);
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex items-center gap-2 text-sm text-gray-600">Status<select value={status.value} onChange={e => go({ [status.key]: e.target.value })} className={box}>{status.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        {filters.length > 0 && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors ${on.length ? "border-brand/30 bg-brand-tint text-brand" : "border-gray-300 bg-white text-gray-700 hover:border-gray-400"}`}><SlidersHorizontal aria-hidden="true" className="size-4" />Filter{on.length > 0 && ` (${on.length})`}</button>}
        <form role="search" className="flex min-w-0 flex-1 basis-60 gap-2.5 sm:ml-auto sm:max-w-sm" onSubmit={e => { e.preventDefault(); go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() }); }}>
          <input type="search" name="q" key={search} defaultValue={search} aria-label="Search suppliers" placeholder="Name, code, category or city" className={`${box} min-w-0 flex-1 px-3`} />
          <button className="h-9 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:border-gray-400">Search</button>
        </form>
      </div>
      {open && (
        <div className="mt-3 grid gap-4 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {filters.map(f => <label key={f.key} className="block min-w-0 text-sm text-gray-600">{f.label}<select value={f.value} onChange={e => go({ [f.key]: e.target.value })} className={`${box} mt-1.5 block w-full`}><option value="">Any</option>{f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>)}
        </div>
      )}
      {on.length > 0 && (
        <ul className="mt-3 flex flex-wrap items-center gap-2">
          {on.map(f => <li key={f.key}><button type="button" onClick={() => go({ [f.key]: "" })} aria-label={`Remove the filter ${f.label}: ${f.options.find(o => o.value === f.value)?.label ?? f.value}`} className="inline-flex items-center gap-1.5 rounded-md bg-brand-tint py-1 pl-2.5 pr-1.5 text-sm text-brand">{f.label}: {f.options.find(o => o.value === f.value)?.label ?? f.value}<X aria-hidden="true" className="size-3.5" /></button></li>)}
          <li><button type="button" onClick={() => go(Object.fromEntries(on.map(f => [f.key, ""])))} className="text-sm font-medium text-brand underline-offset-2 hover:underline">Clear</button></li>
        </ul>
      )}
    </div>
  );
}
