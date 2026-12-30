import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { field, secondary } from "@/components/styles";
import { ACTIONS, KINDS, changes, describe, type LogRow } from "@/lib/activity-words";
import { getAuditLogs } from "@/lib/audit";
import { ago } from "@/lib/format";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Activity" };
const PAGE = 50;
const OPEN: Record<string, string> = { REQUISITION: "requisitions", PURCHASE_ORDER: "purchase-orders", SUPPLIER: "suppliers", CONTRACT: "contracts", SOURCING: "sourcing", INVOICE: "invoices" };
const when = (d: Date) => `${d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  if (result.profile.role !== "PROCUREMENT" && result.profile.role !== "ADMIN") redirect("/dashboard");
  const s = await searchParams, text = (k: string) => { const v = s[k]; return (Array.isArray(v) ? v[0] : v)?.trim() ?? ""; };
  const entity = Object.hasOwn(KINDS, text("entity")) ? text("entity") : "", action = Object.hasOwn(ACTIONS, text("action")) ? text("action") : "", q = text("q").slice(0, 100), from = new Date(text("before")), before = Number.isNaN(from.getTime()) ? undefined : from;
  const logs = await getAuditLogs(result.organization.id, { entity: entity || undefined, action: action || undefined, q: q || undefined, before, limit: PAGE + 1 }), rows = logs.slice(0, PAGE);
  const filters = new URLSearchParams(Object.entries({ entity, action, q }).filter(([, v]) => v)), filtered = filters.size > 0;
  const link = (path: string, extra?: Record<string, string>) => { const p = new URLSearchParams(filters); for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v); return p.size ? `${path}?${p}` : path; };
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-semibold text-gray-900">Activity</h1><p className="mt-1 max-w-[62ch] text-sm text-gray-600">Who did what in this workspace. Nobody can change or delete it here.</p></div>
        <a href={link("/api/audit/export")} download className={`${secondary} inline-flex items-center`}>Download as CSV</a>
      </div>
      <form action="/dashboard/history" className="mt-6 flex flex-wrap items-center gap-2.5">
        <input type="search" name="q" defaultValue={q} aria-label="Search" placeholder="Search for a person or a record" className={`${field} !mt-0 max-w-sm flex-1 basis-60`} />
        <select name="entity" defaultValue={entity} aria-label="About" className={`${field} !mt-0 !w-auto`}><option value="">Everything</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select name="action" defaultValue={action} aria-label="What happened" className={`${field} !mt-0 !w-auto`}><option value="">Any change</option>{Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className={secondary}>Show</button>
        {(filtered || before) && <Link href="/dashboard/history" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Clear</Link>}
      </form>
      {rows.length === 0 ? <p className="mt-5 rounded-xl border border-gray-200 bg-white px-5 py-10 text-center text-sm text-gray-600">{filtered ? "Nothing matches that." : before ? "That's everything." : "Nothing has happened yet."}</p> : (
        <ul className="mt-5 max-w-4xl divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">{rows.map(l => {
          const m = l.request as LogRow["request"], more = changes(l), page = m.entityId && m.action !== "DELETED" && OPEN[m.entity ?? ""];
          return (
            <li key={l.id} className="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-5 py-3.5 text-sm">
              <div className="min-w-0 flex-1 basis-72"><p className="break-words text-gray-900">{describe(l as LogRow)}</p>{more.length > 0 && <p className="mt-0.5 break-words text-gray-600">{more.join(". ").replace(/^./, c => c.toUpperCase())}</p>}</div>
              <p className="text-gray-600">{KINDS[m.entity ?? ""] ?? ""}{page && <> <Link href={`/dashboard/${page}/${m.entityId}`} aria-label={`Open ${m.entityLabel ?? "the record"}`} className="ml-2 font-medium text-brand underline-offset-2 hover:underline">Open</Link></>}</p>
              <time dateTime={l.createdAt.toISOString()} title={when(l.createdAt)} className="w-28 text-gray-600 sm:text-right">{ago(l.createdAt)}</time>
            </li>);
        })}</ul>
      )}
      <div className="mt-4 flex gap-5 text-sm font-medium text-brand">{before && <Link href={link("/dashboard/history")} className="underline-offset-2 hover:underline">Newest</Link>}{logs.length > PAGE && <Link href={link("/dashboard/history", { before: rows.at(-1)!.createdAt.toISOString() })} className="underline-offset-2 hover:underline">Older</Link>}</div>
    </div>
  );
}
