import type { POStatus, Prisma } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OrderStatusPill } from "@/components/StatusPill";
import { ago, money } from "@/lib/format";
import { daysLate } from "@/lib/order-journey";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const LIVE: POStatus[] = ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"];
const VIEWS: { key: string; label: string; where?: Prisma.PurchaseOrderWhereInput }[] = [
  { key: "all", label: "All" },
  { key: "approval", label: "In approval", where: { status: "DRAFT", OR: [{ requisition: { status: { in: [...IN_APPROVAL] } } }, { changes: { some: { status: "PENDING" } } }] } },
  { key: "send", label: "To send", where: { status: "DRAFT", changes: { none: { status: "PENDING" } }, OR: [{ requisitionId: null }, { requisition: { status: { notIn: [...IN_APPROVAL] } } }] } },
  { key: "waiting", label: "Awaiting delivery", where: { status: { in: LIVE } } },
  { key: "late", label: "Late", where: { status: { in: LIVE } } },
  { key: "done", label: "Delivered", where: { status: { in: ["RECEIVED", "CLOSED"] } } },
];

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0];
  const base: Prisma.PurchaseOrderWhereInput = { organizationId: organization.id, ...orderScopeFor(profile) };
  const overdue = new Date(new Date().getTime() - 86_400_000);
  const where = (v: (typeof VIEWS)[number]): Prisma.PurchaseOrderWhereInput => ({ AND: [base, v.where ?? {}, v.key === "late" ? { expectedDelivery: { lt: overdue } } : {}] });

  const late = view.key === "late";
  const [rows, counts] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: where(view), orderBy: late ? { expectedDelivery: "asc" } : { createdAt: "desc" }, take: LIMIT, select: { id: true, poNumber: true, status: true, createdAt: true, issuedAt: true, expectedDelivery: true, supplier: { select: { name: true } }, ...WITH_APPROVAL } }),
    Promise.all(VIEWS.map(v => prisma.purchaseOrder.count({ where: where(v) }))),
  ]);
  const count = (v: (typeof VIEWS)[number]) => counts[VIEWS.indexOf(v)];

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Purchase orders</h1>
        {buyer && <Link href="/dashboard/purchase-orders/new" className="inline-flex h-9 items-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">New order</Link>}
      </header>

      <nav aria-label="Filter by status" className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {VIEWS.map(v => { const on = v === view; return <Link key={v.key} href={v.key === "all" ? "/dashboard/purchase-orders" : `/dashboard/purchase-orders?view=${v.key}`} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${on ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-500"}>{count(v)}</span></Link>; })}
      </nav>

      {rows.length === 0 ? (
        <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{view.key === "all" ? "No orders yet. They're raised automatically once a request is approved." : late ? "Nothing is late." : "Nothing in this view."}</p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(p => {
            const l = daysLate(p);
            return (
              <li key={p.id}>
                <Link href={`/dashboard/purchase-orders/${p.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_14rem_9rem]">
                  <span className="min-w-0">
                    <span className={`block truncate text-sm font-medium ${p.supplier ? "text-gray-900" : "text-amber-800"}`}>{p.supplier?.name ?? "No supplier chosen"}</span>
                    <span className="block truncate text-xs text-gray-500">{[p.poNumber, p.requisition?.title].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="order-last col-span-2 flex items-center gap-2.5 md:order-none md:col-span-1"><OrderStatusPill status={p.status} order={p} />{l > 0 && <span className="text-xs font-medium text-red-700">{l} day{l === 1 ? "" : "s"} late</span>}</span>
                  <span className="text-right"><span className="block text-sm text-gray-900">{money(Number(p.totalAmount), p.currency)}</span><span className="block text-xs text-gray-500">{ago(p.issuedAt ?? p.createdAt)}</span></span>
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
