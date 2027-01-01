"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, FileSpreadsheet, FileText, Presentation } from "lucide-react";
import { request } from "@/lib/request";

const FILES = { xlsx: { label: "Excel workbook", what: "Every figure, and the records behind them", icon: FileSpreadsheet }, pptx: { label: "PowerPoint slides", what: "Charts you can edit, ready to present", icon: Presentation }, pdf: { label: "PDF report", what: "To send or print", icon: FileText } };
type Props = { months: number; category: string | null; department: string | null; currency: string; view: string; options: { categories: string[]; departments: string[]; currencies: string[] }; downloads: { format: keyof typeof FILES; href: string }[] };

/** What the whole report covers, in one row, and the ways to take it away. */
export function Filters({ months, category, department, currency, view, options, downloads }: Props) {
  const router = useRouter(), [loading, start] = useTransition(), [open, setOpen] = useState(false), [making, setMaking] = useState<string | null>(null), [error, setError] = useState<string | null>(null), menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !menu.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  function go(set: Partial<Record<"months" | "category" | "department" | "currency", string>>) {
    const all = { view: view === "overview" ? "" : view, months: months === 6 ? "" : String(months), category: category ?? "", department: department ?? "", currency: options.currencies.length > 1 ? currency : "", ...set }, p = new URLSearchParams(Object.entries(all).filter(([k, v]) => v && !(k === "months" && v === "6")));
    start(() => router.push(`/analytics${p.size ? `?${p}` : ""}`, { scroll: false }));
  }
  async function take(format: keyof typeof FILES, href: string) {
    setMaking(format); setError(null);
    const res = await request(href);
    setMaking(null);
    if (!res.ok) return setError((await res.json().catch(() => null))?.error ?? "The file couldn't be made. Please try again.");
    const url = URL.createObjectURL(await res.blob()), a = document.createElement("a");
    a.href = url; a.download = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? `analytics.${format}`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000); setOpen(false);
  }
  const pick = "h-10 max-w-full rounded-lg border border-gray-300 bg-white pl-3 pr-8 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand";
  return (
    <div className="mt-5 print:hidden">
      <div aria-busy={loading} className={`flex flex-wrap items-center gap-2.5 transition-opacity ${loading ? "opacity-60" : ""}`}>
        <select aria-label="Period" value={months} onChange={e => go({ months: e.target.value })} className={pick}><option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12">Last 12 months</option></select>
        <select aria-label="Category" value={category ?? ""} onChange={e => go({ category: e.target.value })} className={`${pick} w-44`}><option value="">All categories</option>{[...new Set([...(category ? [category] : []), ...options.categories])].map(c => <option key={c}>{c}</option>)}</select>
        <select aria-label="Department" value={department ?? ""} onChange={e => go({ department: e.target.value })} className={`${pick} w-44`}><option value="">All departments</option>{[...new Set([...(department ? [department] : []), ...options.departments])].map(d => <option key={d}>{d}</option>)}</select>
        {options.currencies.length > 1 && <select aria-label="Currency" value={currency} onChange={e => go({ currency: e.target.value })} className={pick}>{options.currencies.map(c => <option key={c}>{c}</option>)}</select>}
        {(category || department) && <button type="button" onClick={() => go({ category: "", department: "" })} className="px-1 text-sm font-medium text-brand underline-offset-2 hover:underline">Show everything</button>}
        <div ref={menu} className="relative sm:ml-auto">
          <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover"><Download aria-hidden="true" className="size-4" />Download report<ChevronDown aria-hidden="true" className="size-4" /></button>
          {open && (
            <ul className="absolute left-0 top-12 z-30 w-76 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl sm:left-auto sm:right-0">
              {downloads.map(({ format, href }) => { const { label, what, icon: Icon } = FILES[format]; return <li key={format}><button type="button" disabled={!!making} onClick={() => take(format, href)} className="flex w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-brand-soft disabled:opacity-60"><Icon aria-hidden="true" className="size-5 shrink-0 text-brand" strokeWidth={1.75} /><span><span className="block text-sm font-medium text-gray-900">{making === format ? "Making it…" : label}</span><span className="block text-xs text-gray-500">{what}</span></span></button></li>; })}
            </ul>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}
