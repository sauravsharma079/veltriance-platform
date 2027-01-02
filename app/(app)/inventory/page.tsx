import type { POStatus, Prisma } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrivedPill, ReceiptStatusPill } from "@/components/StatusPill";
import { ago, day } from "@/lib/format";
import { daysLate } from "@/lib/order-journey";
import { LIVE_ORDER } from "@/lib/order-status";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const VIEWS: { key: string; label: string; none: string; where?: Prisma.GoodsReceiptWhereInput }[] = [
  { key: "receive", label: "To receive", none: "Nothing is on its way. Orders appear here once they've been sent to the supplier." },
  { key: "all", label: "All receipts", none: "No receipts yet. Receive an order and its receipt appears here.", where: {} },
  { key: "full", label: "Fully received", none: "No order has been fully received yet.", where: { complete: true, voidedAt: null } },
  { key: "part", label: "Partially received", none: "No order has been partially received.", where: { complete: false, voidedAt: null } },
  { key: "voided", label: "Voided", none: "No receipt has been voided.", where: { voidedAt: { not: null } } },
];
const row = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_14rem_9rem]";

/** What's on its way, and a receipt for everything that came. */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result, buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0];
  // Anyone outside Procurement sees what they can receive themselves, which is what they ordered.
  const scope = orderScopeFor({ id: profile.id, role: buyer ? profile.role : "REQUESTOR" });
  const coming: Prisma.PurchaseOrderWhereInput = { organizationId: organization.id, status: { in: LIVE_ORDER as POStatus[] }, ...scope };
  const where = (v: (typeof VIEWS)[number]): Prisma.GoodsReceiptWhereInput => ({ organizationId: organization.id, purchaseOrder: scope, ...v.where });

  const [orders, receipts, counts] = await Promise.all([
    view.where ? [] : prisma.purchaseOrder.findMany({ where: coming, orderBy: [{ expectedDelivery: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: LIMIT, select: { id: true, poNumber: true, status: true, expectedDelivery: true, supplier: { select: { name: true } }, requisition: { select: { title: true } }, lineItems: { select: { quantity: true, receivedQty: true } } } }),
    view.where ? prisma.goodsReceipt.findMany({ where: where(view), orderBy: { receivedAt: "desc" }, take: LIMIT, include: { receivedBy: { select: { name: true } }, purchaseOrder: { select: { poNumber: true, supplier: { select: { name: true } }, requisition: { select: { title: true } } } } } }) : [],
    Promise.all(VIEWS.map(v => (v.where ? prisma.goodsReceipt.count({ where: where(v) }) : prisma.purchaseOrder.count({ where: coming })))),
  ]);
  const count = counts[VIEWS.indexOf(view)];

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Inventory</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Choose an order to say what arrived. Each time you do, it gets a receipt with its own number.</p>

      <nav aria-label="Filter by what has arrived" className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {VIEWS.map((v, i) => { const on = v === view; return <Link key={v.key} href={i === 0 ? "/inventory" : `/inventory?view=${v.key}`} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${on ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-500"}>{counts[i]}</span></Link>; })}
      </nav>

      {count === 0 ? <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{view.none}</p> : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {orders.map(o => {
            const late = daysLate(o), left = o.lineItems.filter(l => Number(l.receivedQty) < Number(l.quantity)).length;
            return (
              <li key={o.id}>
                <Link href={`/inventory/orders/${o.id}`} className={row}>
                  <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{o.supplier?.name ?? "No supplier chosen"}</span><span className="block truncate text-xs text-gray-500">{[o.poNumber, o.requisition?.title].filter(Boolean).join(" · ")}</span></span>
                  <span className="order-last col-span-2 flex items-center gap-2.5 md:order-none md:col-span-1"><ArrivedPill status={o.status} />{late > 0 && <span className="text-xs font-medium text-red-700">{late} day{late === 1 ? "" : "s"} late</span>}</span>
                  <span className="text-right"><span className="block text-sm text-gray-900">{left} item{left === 1 ? "" : "s"} to come</span><span className="block text-xs text-gray-500">{o.expectedDelivery ? `Due ${day(o.expectedDelivery)}` : "No due date"}</span></span>
                </Link>
              </li>
            );
          })}
          {receipts.map(r => (
            <li key={r.id}>
              <Link href={`/inventory/${r.id}`} className={row}>
                <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{r.receiptNumber}</span><span className="block truncate text-xs text-gray-500">{[r.purchaseOrder.supplier?.name, r.purchaseOrder.poNumber, r.purchaseOrder.requisition?.title].filter(Boolean).join(" · ")}</span></span>
                <span className="order-last col-span-2 md:order-none md:col-span-1"><ReceiptStatusPill receipt={r} /></span>
                <span className="min-w-0 text-right"><span className="block truncate text-sm text-gray-900">{r.receivedBy.name}</span><span className="block text-xs text-gray-500">{ago(r.receivedAt)}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {count > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {count}. Use search to find another.</p>}
    </div>
  );
}
