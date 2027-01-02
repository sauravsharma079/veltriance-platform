import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { VoidReceipt } from "@/components/OrderActions";
import { Heading } from "@/components/RecordPage";
import { ReceiptStatusPill } from "@/components/StatusPill";
import { ago, day } from "@/lib/format";
import { howMuch, isService } from "@/lib/lines";
import { LIVE_ORDER } from "@/lib/order-status";
import { orderScopeFor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { canVoid, stateOf } from "@/lib/receipts";
import { mayReceive } from "@/lib/receiving";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const r = await prisma.goodsReceipt.findFirst({
    where: { id, organizationId: organization.id, purchaseOrder: orderScopeFor(profile) },
    include: {
      receivedBy: { select: { name: true } }, voidedBy: { select: { name: true } }, lines: true,
      purchaseOrder: { select: { id: true, poNumber: true, status: true, createdById: true, requisitionId: true, supplier: { select: { name: true } }, requisition: { select: { title: true, requestor: { select: { name: true } } } }, lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } },
    },
  });
  if (!r) notFound();
  const po = r.purchaseOrder, state = stateOf(r), no = canVoid({ voidedAt: r.voidedAt, orderStatus: po.status, receivedById: r.receivedById }, profile);
  const more = state !== "FULL" && LIVE_ORDER.includes(po.status) && (await mayReceive(profile, po));
  const says = { FULL: "This completed the order", PARTIAL: LIVE_ORDER.includes(po.status) ? "Some of the order is still to come" : "The rest of the order came separately", VOIDED: "This receipt was voided, so nothing on it counts as received" }[state];
  const lines = po.lineItems.flatMap(l => r.lines.filter(x => x.poLineId === l.id).map(x => {
    const amount = (n: number) => (l.pricingType === "AMOUNT" ? `${Math.round(n * 100)}%` : howMuch({ quantity: n, unit: l.unit }));
    return { id: x.id, what: l.description, ordered: l.pricingType === "AMOUNT" ? "Fixed price" : `${amount(Number(l.quantity))} ordered`, ok: Number(x.quantityAccepted) > 0 ? `${amount(Number(x.quantityAccepted))} ${isService(l) ? "done" : "accepted"}` : "None accepted", bad: Number(x.quantityRejected) > 0 ? `${amount(Number(x.quantityRejected))} ${isService(l) ? "not accepted" : "rejected"}: ${x.rejectionReason ?? "no reason given"}` : null };
  }));
  const facts = ([["Order", po.poNumber, `/purchase-orders/${po.id}`], ["Supplier", po.supplier?.name], ["Received by", r.receivedBy.name], ["Received on", day(r.receivedAt)], ["For", po.requisition && `${po.requisition.requestor.name}, ${po.requisition.title}`], ["Supplier's delivery note", r.deliveryNote]] as [string, string | null | undefined, string?][]).filter(([, v]) => v);

  return (
    <div className="max-w-3xl px-4 py-8 md:px-8">
      <p className="text-sm print:hidden"><Link href="/inventory?view=all" className="text-brand underline-offset-2 hover:underline">Inventory</Link></p>
      <header className="mt-3">
        <ReceiptStatusPill receipt={r} />
        <h1 className="mt-2 text-2xl font-semibold text-gray-900">{r.receiptNumber}</h1>
        <p className="mt-1 text-sm text-gray-600">{says}.</p>
      </header>

      {r.voidedAt && (
        <section className="mt-6 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-900">
          <p className="font-medium">Voided by {r.voidedBy?.name ?? "someone who has left"}, {ago(r.voidedAt)}</p>
          {r.voidReason && <p className="mt-1 break-words">Reason: {r.voidReason}</p>}
        </section>
      )}

      <div className="mt-5 flex flex-wrap items-start gap-2.5 print:hidden">
        {more && <Link href={`/inventory/orders/${po.id}`} className="inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">{state === "VOIDED" ? "Receive this order again" : "Receive the rest"}</Link>}
        {!no && <VoidReceipt id={r.id} number={r.receiptNumber} />}
      </div>
      {no && !no.who && !r.voidedAt && <p className="mt-2 text-sm text-gray-500">{no.why}.</p>}

      <div className="mt-8 space-y-10">
        <section>
          <Heading>{lines.length === 1 ? "1 item" : `${lines.length} items`}</Heading>
          <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
            {lines.map(l => (
              <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5 text-sm">
                <div className="min-w-0"><p className="break-words font-medium text-gray-900">{l.what}</p><p className="mt-0.5 text-gray-500">{l.ordered}</p>{l.bad && <p className="mt-0.5 break-words text-red-700">{l.bad}</p>}</div>
                <p className={`text-right ${r.voidedAt ? "text-gray-500 line-through" : "font-medium text-gray-900"}`}>{l.ok}</p>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <Heading>Details</Heading>
          <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{facts.map(([k, v, href]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{href ? <Link href={href} className="text-brand underline-offset-2 hover:underline">{v}</Link> : v}</dd></div>)}</dl>
          {r.notes && <div className="mt-4"><p className="text-sm text-gray-500">Notes</p><p className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-900">{r.notes}</p></div>}
        </section>
      </div>
    </div>
  );
}
