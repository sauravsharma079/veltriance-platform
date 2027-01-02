import type { Prisma, RequisitionStatus } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RequisitionStatusPill } from "@/components/StatusPill";
import { UploadRequisitions } from "@/components/UploadRequisitions";
import { SETTING_UP, statusOf, WITH_APPROVERS } from "@/lib/before-approval";
import { ago, money } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { priceNow, WITH_PRICE } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const VIEWS: { key: string; label: string; statuses?: RequisitionStatus[]; where?: Prisma.RequisitionWhereInput }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts", statuses: ["DRAFT"] },
  { key: "before", label: "Before approval", statuses: [], where: SETTING_UP },
  { key: "approval", label: "In approval", statuses: [...IN_APPROVAL], where: WITH_APPROVERS },
  { key: "approved", label: "Approved and ordered", statuses: ["APPROVED", "PO_CREATED"] },
  { key: "closed", label: "Not approved", statuses: ["REJECTED", "CANCELLED"] },
];

export default async function RequisitionsPage({ searchParams }: { searchParams: Promise<{ view?: string; from?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;

  // Only the buying team sees everyone's; the choice isn't offered to anyone else.
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const everyone = buyer && q.from !== "me";
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0];
  const base: Prisma.RequisitionWhereInput = { organizationId: organization.id, ...(!everyone && { requestorId: profile.id }) };

  const [rows, counts, before] = await Promise.all([
    prisma.requisition.findMany({ where: { AND: [base, view.where ?? (view.statuses ? { status: { in: view.statuses } } : {})] }, orderBy: { createdAt: "desc" }, take: LIMIT, select: { id: true, requisitionNumber: true, title: true, status: true, ...WITH_PRICE, createdAt: true, submittedAt: true, category: true, requestor: { select: { name: true } } } }),
    prisma.requisition.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.requisition.count({ where: { AND: [base, SETTING_UP] } }),
  ]);
  const awards = await awardsFor(organization.id, rows), prices = new Map(rows.map(r => [r.id, priceNow(r, awards.get(r.id))]));
  // Both are stored as in approval. What sets them apart is whether anyone has been asked yet.
  const count = (v: (typeof VIEWS)[number]) => (v.key === "before" ? before : v.key === "approval" ? -before : 0) + counts.reduce((s, c) => (!v.statuses || v.statuses.includes(c.status) ? s + c._count : s), 0);
  const href = (p: { view?: string; from?: string }) => {
    const s = new URLSearchParams();
    const v = p.view ?? view.key, f = p.from ?? (everyone ? "everyone" : "me");
    if (v !== "all") s.set("view", v);
    if (buyer && f === "me") s.set("from", "me");
    return `/requisitions${s.size ? `?${s}` : ""}`;
  };
  const chip = (on: boolean) => `flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${on ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:bg-gray-200/60"}`;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Requisitions</h1>
        <UploadRequisitions />
      </header>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <nav aria-label="Filter by status" className="-mx-4 flex max-w-[100vw] gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
          {VIEWS.map(v => <Link key={v.key} href={href({ view: v.key })} aria-current={v === view ? "true" : undefined} className={chip(v === view)}>{v.label}<span className={v === view ? "text-brand" : "text-gray-500"}>{count(v)}</span></Link>)}
        </nav>
        {buyer && <nav aria-label="Whose requests" className="flex gap-1"><Link href={href({ from: "everyone" })} aria-current={everyone ? "true" : undefined} className={chip(everyone)}>Everyone&apos;s</Link><Link href={href({ from: "me" })} aria-current={!everyone ? "true" : undefined} className={chip(!everyone)}>Mine</Link></nav>}
      </div>

      {rows.length === 0 ? (
        <div className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">
          {view.key === "all" ? <>Nothing here yet. <Link href="/intake" className="font-medium text-brand underline underline-offset-2">Make the first request</Link></> : "Nothing in this view."}
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(r => (
            <li key={r.id}>
              <Link href={`/requisitions/${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_10rem_9rem]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-gray-900">{r.title}</span>
                  <span className="block truncate text-xs text-gray-500">{[r.requisitionNumber, everyone ? r.requestor.name : null, r.category].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="order-last col-span-2 md:order-none md:col-span-1"><RequisitionStatusPill status={statusOf(r)} /></span>
                <span className="text-right"><span className="block text-sm text-gray-900">{prices.get(r.id)!.amount > 0 ? money(prices.get(r.id)!.amount, prices.get(r.id)!.currency) : "No price yet"}</span><span className="block text-xs text-gray-500">{ago(r.submittedAt ?? r.createdAt)}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {count(view) > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing the newest {LIMIT} of {count(view)}. Use search to find an older one.</p>}
    </div>
  );
}
