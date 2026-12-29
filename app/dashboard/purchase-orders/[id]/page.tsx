import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActivityLog } from "@/components/ActivityLog";
import { ChangeOrder, ReceiveGoods, SendOrder } from "@/components/OrderActions";
import { Heading, Panel, Progress } from "@/components/RecordPage";
import { OrderStatusPill } from "@/components/StatusPill";
import { ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { orderHeadline, orderJourney } from "@/lib/order-journey";
import { INVOICE_WORDS, LIVE_ORDER } from "@/lib/order-status";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { mayReceive } from "@/lib/receiving";
import { getCurrentUser } from "@/lib/supabase/server";

const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", invoicing = buyer && hasModule(organization, "INVOICING");

  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: organization.id, ...orderScopeFor(profile) },
    include: {
      supplier: { select: { id: true, name: true, contactName: true, contactEmail: true } }, createdBy: { select: { name: true } }, chartOfAccount: { select: { name: true, code: true } },
      requisition: { select: { id: true, requisitionNumber: true, title: true, requestor: { select: { name: true } } } },
      lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      receipts: { orderBy: { receivedAt: "desc" }, include: { receivedBy: { select: { name: true } }, lines: true } },
      invoices: { orderBy: { createdAt: "desc" }, select: { id: true, invoiceNumber: true, status: true, totalAmount: true, currency: true, createdAt: true } },
    },
  });
  if (!po) notFound();

  const draft = po.status === "DRAFT", live = LIVE_ORDER.includes(po.status);
  const [canReceive, suppliers] = await Promise.all([
    live ? mayReceive(profile, po) : false,
    draft && buyer ? prisma.supplier.findMany({ where: { organizationId: organization.id, OR: [{ status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, { id: po.supplierId ?? "" }] }, orderBy: { name: "asc" }, select: { id: true, name: true, status: true, contactEmail: true, paymentTerms: true, cxmlEndpoint: true } }) : [],
  ]);
  const lines = po.lineItems.map(l => ({ ...l, ordered: Number(l.quantity), received: Number(l.receivedQty), remaining: Math.max(0, Math.round((Number(l.quantity) - Number(l.receivedQty)) * 100) / 100) }));
  const started = lines.some(l => l.received > 0);
  const total = Number(po.totalAmount), tax = Number(po.taxAmount), subtotal = Number(po.subtotal);
  const j = { ...po, receipts: po.receipts.map(r => ({ ...r, rejected: r.lines.reduce((s, l) => s + Number(l.quantityRejected), 0) })) };
  const problems = po.receipts.flatMap(r => r.lines.filter(l => Number(l.quantityRejected) > 0).map(l => ({ id: l.id, text: `${Number(l.quantityRejected)} × ${lines.find(x => x.id === l.poLineId)?.description ?? "item"} rejected: ${l.rejectionReason ?? "no reason given"}`, when: r.receivedAt })));
  const details = ([
    ["Supplier contact", [po.supplier?.contactName, po.supplierEmail ?? po.supplier?.contactEmail].filter(Boolean).join(", ")], ["Payment terms", po.paymentTerms], ["Due", po.expectedDelivery && day(po.expectedDelivery)],
    ["Deliver to", po.deliveryAddress], ["Account", po.chartOfAccount && `${po.chartOfAccount.name} (${po.chartOfAccount.code})`], ["Sent by", po.issuedAt && { EMAIL: "Email", CXML: "cXML", MANUAL: "Outside the platform" }[po.routingMethod]],
  ] as [string, string | null | undefined][]).filter(([, v]) => v);
  const actionFirst = (draft && buyer) || canReceive;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <OrderStatusPill status={po.status} />
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">{po.poNumber}</h1>
          <p className="mt-1 text-sm text-gray-600">{orderHeadline(j)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{money(total, po.currency)}</p>
          {po.requisition && <p className="mt-1 text-sm text-gray-500">For {po.requisition.requestor.name}, <Link href={`/dashboard/requisitions/${po.requisition.id}`} className="text-brand underline-offset-2 hover:underline">{po.requisition.requisitionNumber}</Link></p>}
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {draft && buyer && (
            <Panel title="Send this order">
              <SendOrder suppliers={suppliers.map(s => ({ id: s.id, name: s.name, email: s.contactEmail, terms: s.paymentTerms, endpoint: s.cxmlEndpoint, ready: s.status === "ACTIVE" }))}
                po={{ id: po.id, supplierId: po.supplierId, supplierEmail: po.supplierEmail, paymentTerms: po.paymentTerms, deliveryAddress: po.deliveryAddress, notes: po.notes, expectedDelivery: isoDay(po.expectedDelivery), cxmlEndpoint: po.cxmlEndpoint, routingMethod: po.routingMethod }} />
            </Panel>
          )}
          {canReceive && <Panel title={started ? "Has the rest arrived?" : "Has it arrived?"}><ReceiveGoods poId={po.id} started={started} lines={lines.filter(l => l.remaining > 0).map(l => ({ id: l.id, description: l.description, unit: l.unit, remaining: l.remaining }))} /></Panel>}

          <section>
            <Heading>{lines.length === 1 ? "1 item" : `${lines.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {lines.map(l => (
                <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                    {!draft && po.status !== "CANCELLED" && <p className={`mt-0.5 text-sm ${l.received > 0 && l.remaining > 0 ? "text-amber-800" : "text-gray-500"}`}>{l.remaining === 0 ? "All delivered" : l.received > 0 ? `${l.received} of ${l.ordered} delivered` : "Not delivered yet"}</p>}
                    {l.glAccount && <p className="mt-0.5 break-words font-mono text-xs text-gray-500">{l.glAccount}</p>}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-gray-900">{money(Number(l.lineTotal), po.currency)}</p>
                    <p className="mt-0.5 text-sm text-gray-500">{l.pricingType === "AMOUNT" ? "Fixed amount" : `${l.ordered}${l.unit ? ` ${l.unit}` : ""} × ${money(Number(l.unitPrice), po.currency)}`}</p>
                  </div>
                </li>
              ))}
            </ul>
            <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-right text-sm">
              {tax > 0 && <><dt className="text-gray-500">Before tax</dt><dd className="text-gray-700">{money(subtotal, po.currency)}</dd><dt className="text-gray-500">Tax</dt><dd className="text-gray-700">{money(tax, po.currency)}</dd></>}
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{money(total, po.currency)}</dd>
            </dl>
          </section>

          {problems.length > 0 && <section><Heading>Delivery problems</Heading><ul className="mt-2 space-y-1.5">{problems.map(p => <li key={p.id} className="break-words text-sm text-gray-700">{p.text} <span className="text-gray-500">({ago(p.when)})</span></li>)}</ul></section>}

          {invoicing && po.invoices.length > 0 && (
            <section>
              <Heading>Invoices</Heading>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {po.invoices.map(i => (
                  <li key={i.id}><Link href={`/dashboard/invoices/${i.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3 text-sm hover:text-brand">
                    <span className="min-w-0"><span className="block truncate font-medium text-gray-900">{i.invoiceNumber}</span><span className={i.status === "EXCEPTION" ? "text-red-700" : "text-gray-500"}>{INVOICE_WORDS[i.status] ?? i.status}</span></span>
                    <span className="text-gray-900">{money(Number(i.totalAmount), i.currency)}</span>
                  </Link></li>
                ))}
              </ul>
            </section>
          )}

          {(!draft || !buyer) && details.length > 0 && (
            <section>
              <Heading>Details</Heading>
              <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
              {po.notes && <div className="mt-4"><p className="text-sm text-gray-500">Note to the supplier</p><p className="mt-0.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-900">{po.notes}</p></div>}
            </section>
          )}

          <div className="flex flex-wrap items-start gap-2.5">
            <a href={`/api/purchase-orders/${po.id}/download`} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Open printable copy</a>
            {live && buyer && <ChangeOrder po={{ id: po.id, currency: po.currency, subtotal, supplier: po.supplier?.name ?? "The supplier", paymentTerms: po.paymentTerms ?? "", deliveryAddress: po.deliveryAddress ?? "", notes: po.notes ?? "", expectedDelivery: isoDay(po.expectedDelivery) }}
              lines={lines.map(l => ({ id: l.id, description: l.description, unit: l.unit, quantity: l.ordered, unitPrice: Number(l.unitPrice), received: l.received, fixed: l.pricingType === "AMOUNT" }))} />}
          </div>
        </div>

        <aside className={`space-y-10 lg:order-none ${actionFirst ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={orderJourney(j, invoicing)} /></section>
          {buyer && <div className="hidden lg:block"><ActivityLog entity="PURCHASE_ORDER" entityId={po.id} title="Activity" /></div>}
        </aside>
      </div>
    </div>
  );
}
