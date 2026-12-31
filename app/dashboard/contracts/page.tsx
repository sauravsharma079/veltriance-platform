import type { ContractStatus, Prisma } from "@prisma/client";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ContractStatusPill } from "@/components/StatusPill";
import { contractType, ending } from "@/lib/contract-rules";
import { expireContracts } from "@/lib/contracts";
import { ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const VIEWS: { key: string; label: string; empty: string; statuses?: ContractStatus[]; soon?: boolean }[] = [
  { key: "all", label: "All", empty: "No contracts yet. Write one here, agree it with the supplier and have everyone sign it." },
  { key: "writing", label: "Being written", empty: "Nothing is being written.", statuses: ["DRAFT"] },
  { key: "supplier", label: "With the supplier", empty: "Nothing is with a supplier.", statuses: ["NEGOTIATION"] },
  { key: "approve", label: "In approval", empty: "Nothing is waiting for approval.", statuses: ["PENDING_APPROVAL"] },
  { key: "sign", label: "Out for signature", empty: "Nothing is out for signature.", statuses: ["PENDING_SIGNATURE"] },
  { key: "live", label: "In force", empty: "No contracts are in force.", statuses: ["ACTIVE"] },
  { key: "ending", label: "Ending soon", empty: "Nothing ends soon.", statuses: ["ACTIVE"], soon: true },
  { key: "over", label: "Over", empty: "Nothing has ended or been cancelled.", statuses: ["EXPIRED", "TERMINATED", "CANCELLED"] },
];

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "CONTRACTS")) notFound();
  await expireContracts(organization.id); // an end date that has passed counts now, not at tomorrow's check
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0], now = new Date();
  // How soon is "soon" depends on each contract's own notice period, so those are picked out here rather than by the database.
  const live = await prisma.contract.findMany({ where: { organizationId: organization.id, status: "ACTIVE", endDate: { not: null } }, select: { id: true, status: true, endDate: true, noticeDays: true } });
  const soon = live.filter(c => ending(c, now)?.soon).map(c => c.id);
  const where: Prisma.ContractWhereInput = { organizationId: organization.id, ...(view.statuses && { status: { in: view.statuses } }), ...(view.soon && { id: { in: soon } }) };
  const [rows, statuses] = await Promise.all([
    prisma.contract.findMany({ where, orderBy: view.soon ? { endDate: "asc" } : { updatedAt: "desc" }, take: LIMIT, select: { id: true, contractNumber: true, title: true, type: true, status: true, value: true, currency: true, endDate: true, noticeDays: true, autoRenew: true, updatedAt: true, supplier: { select: { name: true } }, signatories: { select: { status: true } } } }),
    prisma.contract.groupBy({ by: ["status"], where: { organizationId: organization.id }, _count: true }),
  ]);
  const count = (v: (typeof VIEWS)[number]) => v.soon ? soon.length : statuses.reduce((s, c) => (!v.statuses || v.statuses.includes(c.status) ? s + c._count : s), 0);

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Contracts</h1>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/dashboard/contracts/clauses" className="inline-flex h-9 items-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Clause library</Link>
          <Link href="/dashboard/contracts/new" className="inline-flex h-9 items-center rounded-lg bg-brand px-3.5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">New contract</Link>
        </div>
      </header>
      <nav aria-label="Filter by status" className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {VIEWS.map(v => { const on = v === view; return <Link key={v.key} href={v.key === "all" ? "/dashboard/contracts" : `/dashboard/contracts?view=${v.key}`} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${on ? "bg-brand-tint text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-400"}>{count(v)}</span></Link>; })}
      </nav>

      {rows.length === 0 ? <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{view.empty}</p> : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(c => {
            const e = ending(c, now), signed = c.signatories.filter(s => s.status === "SIGNED").length;
            return (
              <li key={c.id}>
                <Link href={`/dashboard/contracts/${c.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_15rem_10rem]">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{c.title}</span><span className="block truncate text-xs text-gray-500">{[c.contractNumber, c.supplier?.name ?? "No supplier yet", contractType(c.type)].join(" · ")}</span></span>
                  <span className="order-last col-span-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 md:order-none md:col-span-1"><ContractStatusPill status={c.status} />{c.status === "PENDING_SIGNATURE" && <span className="text-xs text-gray-600">{signed} of {c.signatories.length} signed</span>}{e?.soon && <span className="text-xs font-medium text-amber-800">{e.noticePassed ? (c.autoRenew ? "Too late to stop renewal" : "Ending soon") : `Give notice by ${day(e.noticeBy)}`}</span>}</span>
                  <span className="text-right"><span className="block text-sm text-gray-900">{c.value == null ? "No value" : money(Number(c.value), c.currency)}</span><span className="block text-xs text-gray-500">{c.status === "ACTIVE" && c.endDate ? `${c.autoRenew ? "Renews" : "Ends"} ${day(c.endDate)}` : ago(c.updatedAt, now)}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {count(view) > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {count(view)}. Use search to find another.</p>}
    </div>
  );
}
