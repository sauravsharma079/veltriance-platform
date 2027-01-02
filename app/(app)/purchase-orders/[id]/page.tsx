import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccountCodeSection } from "@/components/AccountCodeSection";
import { ActivityLog } from "@/components/ActivityLog";
import { chartsFor } from "@/lib/account-codes-server";
import { AskToAgree, CancelOrder, ChangeOrder, PriceOrder, ReceiveGoods, SendOrder, WithdrawChange } from "@/components/OrderActions";
import { AskForApproval } from "@/components/DirectOrder";
import { DecisionForm } from "@/components/RequisitionActions";
import { Facts, Heading, Panel, Progress } from "@/components/RecordPage";
import { OrderStatusPill, ReceiptStatusPill, TonePill } from "@/components/StatusPill";
import { aboutOptions } from "@/lib/direct-order-options";
import { changeSummary } from "@/lib/change-words";
import { ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { higherOrderFacts } from "@/lib/decision-facts";
import { INCREASE_LIMIT_PCT, cancelBlocker, changeApprovers, unpack } from "@/lib/order-change";
import { orderHeadline, orderJourney } from "@/lib/order-journey";
import { howMuch, isService, kindOf, progressOf, termsOf } from "@/lib/lines";
import { CHANGE_STATUS, INVOICE_WORDS, LIVE_ORDER } from "@/lib/order-status";
import { approvalOf, canPrice, hasNoPrice, isDirect, isOver, WITH_APPROVAL } from "@/lib/order-approval";
import { orderScopeFor } from "@/lib/permissions";
import { greeting, placeText, type SiteChoice } from "@/lib/supplier-sites";
import { siteChoices } from "@/lib/supplier-sites-server";
import { prisma } from "@/lib/prisma";
import { contractBlocker } from "@/lib/request-contract";
import { mayReceive } from "@/lib/receiving";
import { getCurrentUser } from "@/lib/supabase/server";

const plain = "inline-flex h-10 items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400";
const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", invoicing = buyer && hasModule(organization, "INVOICING");

  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: organization.id, ...orderScopeFor(profile) },
    include: {
      supplier: { select: { id: true, name: true, status: true, contactName: true, contactEmail: true } }, site: true, createdBy: { select: { name: true } },
      requisition: { select: { ...WITH_APPROVAL.requisition.select, department: true, costCenter: true, category: true, requestor: { select: { name: true } } } },
      lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      receipts: { orderBy: { receivedAt: "desc" }, include: { receivedBy: { select: { name: true } }, lines: true } },
      changes: { where: { status: "PENDING" }, take: 1, include: { requestedBy: { select: { name: true } } } }, // only what's still to be decided: see earlier
      invoices: { orderBy: { createdAt: "desc" }, select: { id: true, invoiceNumber: true, status: true, totalAmount: true, currency: true, createdAt: true } },
    },
  });
  if (!po) notFound();

  const draft = po.status === "DRAFT", live = LIVE_ORDER.includes(po.status);
  const change = po.changes[0] ?? null, approval = draft ? approvalOf(po) : "given", over = draft && isOver(po), fixed = isDirect(po.requisition?.customFieldAnswers) || over;
  const sendable = draft && buyer && approval === "given", unasked = draft && buyer && approval === "needed" && !over;
  const [approvers, theirs, suppliers, about, facts, charts, choices, unsigned, earlier] = await Promise.all([
    change ? changeApprovers(change).then(a => a.people) : [],
    mayReceive(profile, po),
    sendable || unasked ? prisma.supplier.findMany({ where: { organizationId: organization.id, OR: [{ status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, { id: po.supplierId ?? "" }] }, orderBy: { name: "asc" }, select: { id: true, name: true, status: true, contactName: true, contactEmail: true, paymentTerms: true, poTransmissionMethod: true, cxmlEndpoint: true } }) : [],
    unasked ? aboutOptions(organization.id, profile) : null,
    over && change ? higherOrderFacts(po, organization.id) : [],
    chartsFor(organization.id, true),
    sendable || unasked ? siteChoices(organization.id, true, undefined, 1) : ({} as Record<string, SiteChoice>),
    draft ? contractBlocker(po) : null,
    prisma.orderChange.findMany({ where: { purchaseOrderId: po.id, status: { not: "PENDING" } }, orderBy: { createdAt: "desc" }, include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } } }),
  ]);
  // An unsent order that cost more than its request was agreed to, which isn't a change to what the supplier has.
  const past = earlier.filter(c => c.summary.length > 0 || unpack(c.revision).lineItems.length > 0), canReceive = live && theirs, counted = po.receipts.filter(r => !r.voidedAt);
  const contractOn = unsigned && po.requisition ? await prisma.contract.findFirst({ where: { organizationId: organization.id, requisitionId: po.requisition.id, supplierId: po.supplierId, status: { notIn: ["CANCELLED", "TERMINATED", "EXPIRED"] } }, orderBy: { createdAt: "desc" }, select: { id: true, contractNumber: true } }) : null;
  const lines = po.lineItems.map(l => ({ ...l, ordered: Number(l.quantity), received: Number(l.receivedQty), remaining: Math.max(0, Math.round((Number(l.quantity) - Number(l.receivedQty)) * 100) / 100) }));
  const started = lines.some(l => l.received > 0), open = lines.filter(l => l.remaining > 0), waiting = kindOf(open), all = kindOf(lines);
  const total = Number(po.totalAmount), tax = Number(po.taxAmount), subtotal = Number(po.subtotal);
  const j = { ...po, receipts: counted.map(r => ({ ...r, rejected: r.lines.reduce((s, l) => s + Number(l.quantityRejected), 0) })), unsigned: !!unsigned };
  const problems = counted.flatMap(r => r.lines.filter(l => Number(l.quantityRejected) > 0).map(l => ({ id: l.id, text: (x => `${x?.pricingType === "AMOUNT" ? `${Math.round(Number(l.quantityRejected) * 100)}% of` : `${Number(l.quantityRejected)}${x && isService(x) && x.unit ? ` ${x.unit} of` : " ×"}`} ${x?.description ?? "item"} ${x && isService(x) ? "not accepted" : "rejected"}: ${l.rejectionReason ?? "no reason given"}`)(lines.find(x => x.id === l.poLineId)), when: r.receivedAt })));
  const details = ([
    ["Supplier contact", [greeting(po.supplier, po.site, ""), po.supplierEmail ?? po.site?.contactEmail ?? po.supplier?.contactEmail].filter(Boolean).join(", ")], ["Ordered from", po.site && [po.site.name, placeText(po.site)].filter(Boolean).join(", ")], ["Payment terms", po.paymentTerms], ["Due", po.expectedDelivery && day(po.expectedDelivery)],
    [all === "services" ? "Where" : "Deliver to", po.deliveryAddress], ["Sent by", po.issuedAt && { EMAIL: "Email", CXML: "cXML", MANUAL: "Outside the platform" }[po.routingMethod]],
  ] as [string, string | null | undefined][]).filter(([, v]) => v);
  const deciding = approvers.some(a => a.id === profile.id);
  const changeText = change ? changeSummary(po, unpack(change.revision)) : [], bigger = !!change && Number(change.totalAfter) > Number(change.totalBefore);
  const noCancel = cancelBlocker({ status: po.status, received: started, liveInvoices: po.invoices.filter(i => i.status !== "REJECTED").length });
  const supplierEmail = po.supplierEmail ?? po.site?.contactEmail ?? po.supplier?.contactEmail;
  const unpriced = draft && buyer && !change && canPrice(po) ? lines.filter(l => Number(l.lineTotal) <= 0) : [], nothing = hasNoPrice(po);
  const actionFirst = sendable || unasked || canReceive || deciding;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <OrderStatusPill status={po.status} order={po} />
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">{po.poNumber}</h1>
          <p className="mt-1 break-words text-sm text-gray-600">{orderHeadline(j)}{po.status === "CANCELLED" && po.cancelReason ? `: ${po.cancelReason}` : ""}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{nothing ? "No price yet" : money(total, po.currency)}</p>
          {po.requisition && <p className="mt-1 text-sm text-gray-500">For {po.requisition.requestor.name}, <Link href={`/requisitions/${po.requisition.id}`} className="text-brand underline-offset-2 hover:underline">{po.requisition.requisitionNumber}</Link></p>}
        </div>
      </header>

      <div className="mt-5 flex flex-wrap items-start gap-2.5">
        {live && theirs && !change && <ChangeOrder asks={!buyer} po={{ id: po.id, currency: po.currency, subtotal, taxRate: subtotal > 0 ? tax / subtotal : 0, approvedTotal: Number(po.approvedTotal ?? po.totalAmount), limitPct: INCREASE_LIMIT_PCT, supplier: po.supplier?.name ?? "The supplier", paymentTerms: po.paymentTerms ?? "", deliveryAddress: po.deliveryAddress ?? "", notes: po.notes ?? "", expectedDelivery: isoDay(po.expectedDelivery) }}
          lines={lines.map(l => ({ id: l.id, description: l.description, unit: l.unit, quantity: l.ordered, unitPrice: Number(l.unitPrice), received: l.received, fixed: l.pricingType === "AMOUNT", service: isService(l) }))} />}
        {invoicing && !draft && po.status !== "CANCELLED" && <Link href={`/invoices/new?po=${po.id}`} className={plain}>Enter an invoice</Link>}
        <a href={`/api/purchase-orders/${po.id}/download`} target="_blank" rel="noopener noreferrer" className={plain}>Open printable copy</a>
        {theirs && !noCancel && <CancelOrder poId={po.id} tells={draft ? null : supplierEmail ? `${po.supplier?.name ?? "The supplier"} is told by email at ${supplierEmail}, with your reason.` : "There's no email address for this supplier, so you'll need to tell them yourself."} />}
      </div>
      {theirs && noCancel && po.status !== "CANCELLED" && po.status !== "CLOSED" && <p className="mt-2 text-sm text-gray-500">This order can&apos;t be cancelled now. {noCancel}.</p>}

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {over && approval === "needed" && (
            <Panel title="This costs more than was approved">
              <p className="mt-1 text-sm text-gray-600">{po.requisition!.requisitionNumber} was approved for {money(Number(po.requisition!.totalAmount), po.requisition!.currency)} and this order is {money(total, po.currency)}. Someone else has to agree before it can be sent.</p>
              {buyer && <AskToAgree poId={po.id} />}
            </Panel>
          )}
          {over && change && (
            <Panel title={deciding ? "Agree to the higher price?" : "Waiting for approval"}>
              <p className="mt-1 text-sm text-gray-600">{po.requisition!.requisitionNumber} was approved for {money(Number(change.totalBefore), po.requisition!.currency)}. This order is <strong className="font-semibold text-gray-900">{money(Number(change.totalAfter), po.currency)}</strong>. {deciding ? "It goes to the supplier if you approve, and is cancelled if you don't." : `Waiting for ${approvers.map(a => a.name).join(" or ") || "an Admin"} to agree. Nothing is sent until then.`}</p>
              {deciding && change.requestedById === profile.id && <p className="mt-2 text-sm text-gray-600">This is your own order. You can decide it only because nobody else here can, and it&apos;s recorded as self-approved.</p>}
              {facts.length > 0 && <Facts facts={facts} />}
              {deciding && <DecisionForm url={`/api/purchase-orders/${po.id}/change`} />}
            </Panel>
          )}
          {!draft && change && (
            <Panel title={deciding ? "Approve this change?" : "A change is waiting for approval"}>
              <p className="mt-1 text-sm text-gray-600">{change.requestedBy.name} wants to {bigger ? <>raise this order from {money(Number(change.totalBefore), po.currency)} to <strong className="font-semibold text-gray-900">{money(Number(change.totalAfter), po.currency)}</strong></> : "change this order"}. {deciding ? "The supplier gets the new version if you approve." : `Waiting for ${approvers.map(a => a.name).join(" or ") || "an Admin"}. The order stays as it is until then.`}</p>
              <ul className="mt-3 space-y-1.5">{changeText.map(t => <li key={t} className="break-words text-sm text-gray-900">{t}</li>)}</ul>
              {change.reason && <p className="mt-3 break-words text-sm text-gray-600">Reason: {change.reason}</p>}
              {deciding ? <DecisionForm url={`/api/purchase-orders/${po.id}/change`} /> : (buyer || change.requestedById === profile.id) && <WithdrawChange poId={po.id} />}
            </Panel>
          )}
          {draft && approval === "waiting" && !change && (
            <Panel title="Waiting for approval">
              <p className="mt-1 text-sm text-gray-600">{po.routingMethod === "MANUAL" ? "You can send this order once it's approved." : `This order goes to ${po.supplier?.name ?? "the supplier"} by itself once it's approved.`} <Link href={`/requisitions/${po.requisition!.id}`} className="font-medium text-brand underline-offset-2 hover:underline">See who is deciding</Link></p>
            </Panel>
          )}
          {unpriced.length > 0 && (
            <Panel title={unpriced.length === 1 ? "Add the price" : "Add the prices"}>
              <p className="mt-1 text-sm text-gray-600">{po.requisition ? `${po.requisition.requisitionNumber} was approved without ${nothing ? "a price" : "every price"}. Someone else agrees to the total, and then the order goes to ${po.supplier?.name ?? "the supplier"}.` : "Approvers need to know what this costs before they can decide."}</p>
              <PriceOrder asks={!!po.requisition} po={{ id: po.id, currency: po.currency, priced: subtotal }} lines={unpriced.map(l => ({ id: l.id, description: l.description, howMuch: l.pricingType === "AMOUNT" ? "Fixed price" : howMuch(l), quantity: Number(l.quantity), fixed: l.pricingType === "AMOUNT" }))} />
            </Panel>
          )}
          {about && !nothing && <Panel title="Ask for approval"><AskForApproval poId={po.id} currency={po.currency} options={about} suppliers={po.supplierId ? null : suppliers.filter(s => s.status === "ACTIVE").map(s => ({ id: s.id, name: s.name }))} choices={choices} deliverTo={po.deliveryAddress} /></Panel>}
          {sendable && !nothing && unsigned && (
            <Panel title="Waiting for a signed contract">
              <p className="mt-1 text-sm text-gray-600">{unsigned}.</p>
              {contractOn && <Link href={`/contracts/${contractOn.id}`} className="mt-3 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">Open {contractOn.contractNumber}</Link>}
            </Panel>
          )}
          {sendable && !nothing && !unsigned && (
            <Panel title="Send this order">
              <SendOrder fixedSupplier={fixed && !!po.supplierId} choices={choices} suppliers={suppliers.map(s => ({ ...s, ready: s.status === "ACTIVE" }))}
                po={{ id: po.id, supplierId: po.supplierId, siteId: po.siteId, supplierEmail: po.supplierEmail, paymentTerms: po.paymentTerms, deliveryAddress: po.deliveryAddress, notes: po.notes, expectedDelivery: isoDay(po.expectedDelivery), cxmlEndpoint: po.cxmlEndpoint, routingMethod: po.routingMethod }} />
            </Panel>
          )}
          {canReceive && <Panel title={waiting === "services" ? (started ? "Is the rest of the work done?" : "Is the work done?") : waiting === "both" ? "Has it been delivered and done?" : started ? "Has the rest arrived?" : "Has it arrived?"}><ReceiveGoods poId={po.id} started={started} lines={open.map(l => ({ id: l.id, description: l.description, unit: l.unit, remaining: l.remaining, service: isService(l), fixed: l.pricingType === "AMOUNT" }))} /></Panel>}

          <section>
            <Heading>{lines.length === 1 ? "1 item" : `${lines.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {lines.map(l => (
                <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                    {!draft && po.status !== "CANCELLED" && <p className={`mt-0.5 text-sm ${l.received > 0 && l.remaining > 0 ? "text-amber-800" : "text-gray-500"}`}>{progressOf(l)}</p>}
                    {termsOf(l).map(t => <p key={t} className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-500">{t}</p>)}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-gray-900">{draft && Number(l.lineTotal) <= 0 ? "No price yet" : money(Number(l.lineTotal), po.currency)}</p>
                    <p className="mt-0.5 text-sm text-gray-500">{l.pricingType === "AMOUNT" ? "Fixed price" : draft && Number(l.unitPrice) <= 0 ? howMuch(l) : `${howMuch(l)} × ${money(Number(l.unitPrice), po.currency)}`}</p>
                  </div>
                </li>
              ))}
            </ul>
            <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-right text-sm">
              {tax > 0 && <><dt className="text-gray-500">Before tax</dt><dd className="text-gray-700">{money(subtotal, po.currency)}</dd><dt className="text-gray-500">Tax</dt><dd className="text-gray-700">{money(tax, po.currency)}</dd></>}
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{money(total, po.currency)}</dd>
            </dl>
          </section>

          {/* An order nobody has asked about yet is coded in the form for its approvers. */}
          {!unasked && <AccountCodeSection on="order" id={po.id} charts={charts} lines={po.lineItems} chartId={po.chartOfAccountId} canChange={buyer && po.status !== "CANCELLED"} />}

          {po.receipts.length > 0 && (
            <section>
              <Heading>Receipts</Heading>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {po.receipts.map(r => (
                  <li key={r.id}><Link href={`/inventory/${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 py-3 text-sm hover:text-brand">
                    <span className="min-w-0"><span className="block font-medium text-gray-900">{r.receiptNumber}</span><span className="block truncate text-gray-500">{r.receivedBy.name}, {ago(r.receivedAt)}</span></span>
                    <ReceiptStatusPill receipt={r} />
                  </Link></li>
                ))}
              </ul>
            </section>
          )}

          {past.length > 0 && (
            <section>
              <Heading>Change orders</Heading>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {past.map(c => (
                  <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5 text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-gray-900">{c.number ? `Change ${c.number}` : "Change"}{Number(c.totalAfter) !== Number(c.totalBefore) && <span className="font-normal text-gray-500">, {money(Number(c.totalBefore), po.currency)} to {money(Number(c.totalAfter), po.currency)}</span>}</p>
                      {c.summary.map(t => <p key={t} className="break-words text-gray-700">{t}</p>)}
                      {c.reason && <p className="break-words text-gray-500">Reason: {c.reason}</p>}
                      {c.comment && <p className="break-words text-gray-500">{c.decidedBy?.name ?? "Comment"}: {c.comment}</p>}
                      <p className="text-gray-500">{c.requestedBy.name}, {ago(c.createdAt)}</p>
                    </div>
                    <span><TonePill {...CHANGE_STATUS[c.status]} /></span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {problems.length > 0 && <section><Heading>{all === "goods" ? "Delivery problems" : "Problems"}</Heading><ul className="mt-2 space-y-1.5">{problems.map(p => <li key={p.id} className="break-words text-sm text-gray-700">{p.text} <span className="text-gray-500">({ago(p.when)})</span></li>)}</ul></section>}

          {invoicing && po.invoices.length > 0 && (
            <section>
              <Heading>Invoices</Heading>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {po.invoices.map(i => (
                  <li key={i.id}><Link href={`/invoices/${i.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3 text-sm hover:text-brand">
                    <span className="min-w-0"><span className="block truncate font-medium text-gray-900">{i.invoiceNumber}</span><span className={i.status === "EXCEPTION" ? "text-red-700" : "text-gray-500"}>{INVOICE_WORDS[i.status] ?? i.status}</span></span>
                    <span className="text-gray-900">{money(Number(i.totalAmount), i.currency)}</span>
                  </Link></li>
                ))}
              </ul>
            </section>
          )}

          {(!sendable || nothing) && details.length > 0 && (
            <section>
              <Heading>Details</Heading>
              <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
              {po.notes && <div className="mt-4"><p className="text-sm text-gray-500">Note to the supplier</p><p className="mt-0.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-900">{po.notes}</p></div>}
            </section>
          )}
        </div>

        <aside className={`space-y-10 lg:order-none ${actionFirst ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={orderJourney(j, invoicing)} /></section>
          {buyer && <div className="hidden lg:block"><ActivityLog entity="PURCHASE_ORDER" entityId={po.id} title="Activity" /></div>}
        </aside>
      </div>
    </div>
  );
}
