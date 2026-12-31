import type { Prisma, SourcingStatus } from "@prisma/client";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { SourcingStatusPill } from "@/components/StatusPill";
import { When } from "@/components/When";
import { ago } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { closeOverdueEvents } from "@/lib/sourcing";
import { getCurrentUser } from "@/lib/supabase/server";

// Leaves time for the agent that closing a request may start.
export const maxDuration = 300;

const LIMIT = 100;
const VIEWS: { key: string; label: string; empty: string; statuses?: SourcingStatus[] }[] = [
  { key: "all", label: "All", empty: "Nothing out for quotes yet. Ask a few suppliers to price what you need, then compare what they send." },
  { key: "prepare", label: "To send", empty: "Nothing waiting to be sent.", statuses: ["DRAFT"] },
  { key: "open", label: "Out for quotes", empty: "Nothing is out for quotes.", statuses: ["OPEN"] },
  { key: "decide", label: "To decide", empty: "Nothing to decide.", statuses: ["EVALUATION"] },
  { key: "done", label: "Supplier chosen", empty: "No suppliers chosen yet.", statuses: ["AWARDED"] },
  { key: "cancelled", label: "Cancelled", empty: "Nothing has been cancelled.", statuses: ["CANCELLED"] },
];

export default async function SourcingPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "SOURCING")) notFound();
  await closeOverdueEvents(organization.id); // a due date that has passed counts now, not at tomorrow's check
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0];
  const where: Prisma.SourcingEventWhereInput = { organizationId: organization.id, ...(view.statuses && { status: { in: view.statuses } }) };
  const [rows, statuses] = await Promise.all([
    prisma.sourcingEvent.findMany({ where, orderBy: view.key === "open" ? { deadline: "asc" } : { updatedAt: "desc" }, take: LIMIT, select: { id: true, eventNumber: true, title: true, status: true, deadline: true, createdAt: true, awardedInviteId: true, awardedAt: true, owner: { select: { name: true } }, invites: { select: { id: true, name: true, bid: { select: { id: true } } } } } }),
    prisma.sourcingEvent.groupBy({ by: ["status"], where: { organizationId: organization.id }, _count: true }),
  ]);
  const count = (v: (typeof VIEWS)[number]) => statuses.reduce((s, c) => (!v.statuses || v.statuses.includes(c.status) ? s + c._count : s), 0);
  const now = new Date();

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Sourcing</h1>
        <Link href="/dashboard/sourcing/new" className="inline-flex h-9 items-center rounded-lg bg-brand px-3.5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">Ask for quotes</Link>
      </header>
      <nav aria-label="Filter by status" className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {VIEWS.map(v => { const on = v === view; return <Link key={v.key} href={v.key === "all" ? "/dashboard/sourcing" : `/dashboard/sourcing?view=${v.key}`} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${on ? "bg-brand-tint text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-400"}>{count(v)}</span></Link>; })}
      </nav>

      {rows.length === 0 ? <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{view.empty}</p> : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(e => {
            const got = e.invites.filter(i => i.bid).length, winner = e.invites.find(i => i.id === e.awardedInviteId)?.name;
            return (
              <li key={e.id}>
                <Link href={`/dashboard/sourcing/${e.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_9rem_13rem]">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{e.title}</span><span className="block truncate text-xs text-gray-500">{e.eventNumber} · {e.owner.name}</span></span>
                  <span><SourcingStatusPill status={e.status} /></span>
                  <span className="col-span-2 text-sm text-gray-700 md:col-span-1 md:text-right">
                    <span className="block truncate">{e.status === "AWARDED" && winner ? winner : e.status === "DRAFT" ? `${e.invites.length} supplier${e.invites.length === 1 ? "" : "s"} listed` : `${got} of ${e.invites.length} quoted`}</span>
                    <span className="block text-xs text-gray-500">{e.status === "OPEN" && e.deadline ? <>Due <When at={e.deadline.toISOString()} /></> : e.status === "AWARDED" && e.awardedAt ? ago(e.awardedAt, now) : `Started ${ago(e.createdAt, now)}`}</span>
                  </span>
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
