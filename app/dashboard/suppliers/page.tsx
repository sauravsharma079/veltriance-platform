import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RiskPill, SupplierStatusPill } from "@/components/StatusPill";
import { ago } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const FINISHED: Prisma.SupplierWhereInput = { OR: [{ portalSubmittedAt: { not: null } }, { onboardingStage: { in: ["COMPLIANCE_REVIEW", "PROCUREMENT_APPROVAL"] } }] };
type View = { key: string; label: string; where: Prisma.SupplierWhereInput; empty: string };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const [params, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", onboarding = hasModule(organization, "SUPPLIER_RISK"), seesRisk = onboarding && profile.role !== "REQUESTOR";
  const pending = { status: "PENDING_APPROVAL" as const };
  const views: View[] = [
    { key: "all", label: "All", where: {}, empty: "No suppliers yet." },
    ...(onboarding ? [{ key: "review", label: "To review", where: { ...pending, ...FINISHED }, empty: "Nobody is waiting for a decision." }, { key: "onboarding", label: "Onboarding", where: { ...pending, NOT: FINISHED }, empty: "Nobody is onboarding right now." }]
      : [{ key: "review", label: "To approve", where: pending, empty: "Nobody is waiting for a decision." }]),
    { key: "approved", label: "Approved", where: { status: "ACTIVE" }, empty: "No approved suppliers yet." },
    ...(seesRisk ? [{ key: "risk", label: "High risk", where: { status: { in: ["ACTIVE" as const, "PENDING_APPROVAL" as const] }, riskLevel: { in: ["HIGH", "CRITICAL"] } }, empty: "No supplier is rated high risk." }] : []),
    { key: "stopped", label: "Not in use", where: { status: { in: ["BLOCKED", "INACTIVE"] } }, empty: "Nobody is blocked or retired." },
  ];
  const view = views.find(v => v.key === params.view) ?? views[0];
  const q = (params.q ?? "").trim().slice(0, 100);
  const base: Prisma.SupplierWhereInput = { organizationId: organization.id, ...(q && { AND: [{ OR: (["name", "code", "category", "city"] as const).map(f => ({ [f]: { contains: q, mode: "insensitive" } })) }] }) };
  const [lists, rows, ...counts] = await Promise.all([
    buyer ? prisma.supplierUpload.findMany({ where: { organizationId: organization.id, status: "WAITING" }, orderBy: { createdAt: "asc" }, take: 5, select: { id: true, count: true, uploadedById: true, uploadedByName: true } }) : [],
    prisma.supplier.findMany({ where: { ...base, ...view.where }, orderBy: view.key === "review" ? { createdAt: "asc" } : [{ preferred: "desc" }, { name: "asc" }], take: LIMIT, select: { id: true, name: true, code: true, category: true, city: true, country: true, status: true, preferred: true, riskLevel: true, createdAt: true, portalSubmittedAt: true, portalInvitedAt: true } }),
    ...views.map(v => prisma.supplier.count({ where: { ...base, ...v.where } })),
  ]);
  const href = (key: string) => { const p = new URLSearchParams({ ...(key !== "all" && { view: key }), ...(q && { q }) }).toString(); return `/dashboard/suppliers${p ? `?${p}` : ""}`; };
  const total = counts[views.indexOf(view)];

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Suppliers</h1>
        <div className="flex flex-wrap gap-2.5">
          {buyer && <Link href="/dashboard/suppliers/upload" className="inline-flex h-10 items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Upload a list</Link>}
          <Link href="/dashboard/suppliers/new" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">{buyer ? "Add a supplier" : "Ask for a supplier"}</Link>
        </div>
      </header>

      {lists.length > 0 && <ul className="mt-5 space-y-2">{lists.map(l => <li key={l.id}><Link href={`/dashboard/suppliers/upload/${l.id}`} className="block rounded-xl border border-brand/25 bg-white px-5 py-3.5 text-sm hover:bg-brand-soft"><span className="font-medium text-gray-900">{l.uploadedById === profile.id ? `Your list of ${l.count} is waiting for a colleague` : `${l.uploadedByName} uploaded ${l.count} supplier${l.count === 1 ? "" : "s"} for you to approve`}</span></Link></li>)}</ul>}

      <form action="/dashboard/suppliers" role="search" className="mt-5 flex max-w-md gap-2.5">
        {view.key !== "all" && <input type="hidden" name="view" value={view.key} />}
        <input type="search" name="q" defaultValue={q} key={q} aria-label="Search suppliers" placeholder="Name, code, category or city" className="h-10 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
        <button className="h-10 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:border-gray-400">Search</button>
      </form>

      <nav aria-label="Filter by status" className="-mx-4 mt-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {views.map((v, i) => { const on = v === view; return <Link key={v.key} href={href(v.key)} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${on ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-500"}>{counts[i]}</span></Link>; })}
      </nav>

      {rows.length === 0 ? (
        <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{q ? <>Nothing matches “{q}” here. <Link href="/dashboard/suppliers" className="text-brand underline-offset-2 hover:underline">Show all suppliers</Link></> : view.empty}</p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(s => {
            const note = s.status !== "PENDING_APPROVAL" || !onboarding ? null : s.portalSubmittedAt ? `Finished ${ago(s.portalSubmittedAt)}` : s.portalInvitedAt ? `Invited ${ago(s.portalInvitedAt)}` : "Not invited yet";
            return (
              <li key={s.id}>
                <Link href={`/dashboard/suppliers/${s.id}`} className="grid grid-cols-1 items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_22rem]">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-gray-900">{s.name}{s.preferred && <span className="ml-2 text-xs font-normal text-good">Preferred</span>}</span>
                    <span className="block truncate text-xs text-gray-500">{[s.code, s.category, s.city ?? s.country].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2.5"><SupplierStatusPill status={s.status} />{seesRisk && (s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL") && <RiskPill level={s.riskLevel} />}{note && <span className="text-xs text-gray-500">{note}</span>}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {total > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {total}. Search to find another.</p>}
    </div>
  );
}
