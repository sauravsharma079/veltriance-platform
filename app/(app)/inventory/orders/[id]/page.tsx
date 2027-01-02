import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ReceiveGoods } from "@/components/OrderActions";
import { Heading, Panel } from "@/components/RecordPage";
import { ArrivedPill, OrderStatusPill, ReceiptStatusPill } from "@/components/StatusPill";
import { ago, day } from "@/lib/format";
import { isService, LINE_ORDER, progressOf } from "@/lib/lines";
import { daysLate } from "@/lib/order-journey";
import { LIVE_ORDER } from "@/lib/order-status";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { ARRIVED } from "@/lib/receipts";
import { mayReceive } from "@/lib/receiving";
import { getCurrentUser } from "@/lib/supabase/server";

/** One order, seen from the loading bay: what's still to come, and the button that says it came. */
export default async function ReceiveOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: organization.id, ...orderScopeFor(profile) },
    include: { supplier: { select: { name: true } }, requisition: { select: { id: true, title: true, requestor: { select: { name: true } } } }, lineItems: { orderBy: LINE_ORDER }, receipts: { orderBy: { receivedAt: "desc" }, include: { receivedBy: { select: { name: true } } } } },
  });
  if (!po) notFound();
  const live = LIVE_ORDER.includes(po.status), allowed = live && (await mayReceive(profile, po)), late = daysLate(po);
  const lines = po.lineItems.map(l => ({ ...l, ordered: Number(l.quantity), received: Number(l.receivedQty), remaining: Math.max(0, Math.round((Number(l.quantity) - Number(l.receivedQty)) * 100) / 100) })), open = lines.filter(l => l.remaining > 0);
  const closed = live ? "Only Procurement, an Admin, or whoever ordered this can receive it." : po.status === "DRAFT" ? "This order hasn't been sent to the supplier yet, so there's nothing to receive." : po.status === "CANCELLED" ? "This order was cancelled." : "Everything on this order has been received.";

  return (
    <div className="max-w-3xl px-4 py-8 md:px-8">
      <p className="text-sm"><Link href="/inventory" className="text-brand underline-offset-2 hover:underline">Inventory</Link></p>
      <header className="mt-3">
        {ARRIVED[po.status] ? <ArrivedPill status={po.status} /> : <OrderStatusPill status={po.status} />}
        <h1 className="mt-2 text-2xl font-semibold text-gray-900">Receive {po.poNumber}</h1>
        <p className="mt-1 break-words text-sm text-gray-600">{[po.requisition?.title, po.supplier && `from ${po.supplier.name}`].filter(Boolean).join(" ")}{po.expectedDelivery ? `. Due ${day(po.expectedDelivery)}` : ""}{late ? `, ${late} day${late === 1 ? "" : "s"} late` : ""}{po.requisition ? `. For ${po.requisition.requestor.name}` : ""}</p>
        <p className="mt-2 text-sm"><Link href={`/purchase-orders/${po.id}`} className="font-medium text-brand underline-offset-2 hover:underline">Open the order</Link></p>
      </header>

      <div className="mt-8 space-y-10">
        {allowed ? <Panel title="What came?"><ReceiveGoods poId={po.id} started={po.status === "PARTIALLY_RECEIVED"} lines={open.map(l => ({ id: l.id, description: l.description, unit: l.unit, remaining: l.remaining, service: isService(l), fixed: l.pricingType === "AMOUNT" }))} /></Panel>
          : <p className="rounded-xl border border-gray-200 bg-white px-5 py-4 text-sm text-gray-600">{closed}</p>}

        <section>
          <Heading>{lines.length === 1 ? "1 item" : `${lines.length} items`}</Heading>
          <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
            {lines.map(l => <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3 text-sm"><span className="min-w-0 break-words font-medium text-gray-900">{l.description}</span><span className={l.received > 0 && l.remaining > 0 ? "text-amber-800" : "text-gray-500"}>{progressOf(l)}</span></li>)}
          </ul>
        </section>

        {po.receipts.length > 0 && (
          <section>
            <Heading>Receipts so far</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {po.receipts.map(r => <li key={r.id}><Link href={`/inventory/${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 py-3 text-sm"><span className="min-w-0"><span className="block font-medium text-gray-900">{r.receiptNumber}</span><span className="block truncate text-gray-500">{r.receivedBy.name}, {ago(r.receivedAt)}</span></span><ReceiptStatusPill receipt={r} /></Link></li>)}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
