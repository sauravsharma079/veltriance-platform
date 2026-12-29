import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActivityLog } from "@/components/ActivityLog";
import { ApproveInvoice, CheckAgain, OverrideInvoice, PayInvoice, RejectInvoice } from "@/components/InvoiceActions";
import { Heading, Panel, Progress } from "@/components/RecordPage";
import { InvoiceStatusPill } from "@/components/StatusPill";
import { day, money } from "@/lib/format";
import type { MatchResult } from "@/lib/invoice-match";
import { daysOverdue, invoiceHeadline, invoiceJourney, UNDECIDED } from "@/lib/invoice-rules";
import { invoiceApprovalVerdict } from "@/lib/invoicing";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "INVOICING")) notFound();
  const inv = await prisma.invoice.findFirst({
    where: { id, organizationId: organization.id },
    include: { lines: true, supplier: { select: { id: true, name: true, status: true, contactEmail: true } }, purchaseOrder: { select: { id: true, poNumber: true } }, createdBy: { select: { name: true } } },
  });
  if (!inv) notFound();
  const [approver, verdict] = await Promise.all([
    inv.approvedById ? prisma.user.findFirst({ where: { id: inv.approvedById, organizationId: organization.id }, select: { name: true } }) : null,
    UNDECIDED.includes(inv.status) ? invoiceApprovalVerdict({ organizationId: organization.id, creatorId: inv.source === "SUPPLIER" ? "" : inv.createdById, approver: profile }) : null,
  ]);

  const match = inv.matchResult as unknown as MatchResult | null, admin = profile.role === "ADMIN";
  const problems = match?.issues.filter(i => i.blocking) ?? [], notes = match?.issues.filter(i => !i.blocking) ?? [], codes = new Set(problems.map(p => p.code));
  const v = { ...inv, approvedBy: approver?.name ?? null, problems: problems.length };
  const over = daysOverdue(inv), undecided = UNDECIDED.includes(inv.status), cur = inv.currency, tax = Number(inv.taxAmount);
  const waitsForGoods = codes.has("NOT_RECEIVED") || codes.has("OVER_INVOICED");
  const refused = verdict && verdict.allowed === false ? verdict.reason : null;
  const tells = inv.source === "SUPPLIER" && inv.supplier.contactEmail ? `${inv.supplier.name} is told by email.` : null;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <InvoiceStatusPill status={inv.status} />
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">Invoice {inv.invoiceNumber}</h1>
          <p className="mt-1 break-words text-sm text-gray-600">{invoiceHeadline(v)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{money(Number(inv.totalAmount), cur)}</p>
          <p className="mt-1 text-sm text-gray-500">From <Link href={`/dashboard/suppliers/${inv.supplier.id}`} className="text-brand underline-offset-2 hover:underline">{inv.supplier.name}</Link>{inv.purchaseOrder && <>, for <Link href={`/dashboard/purchase-orders/${inv.purchaseOrder.id}`} className="text-brand underline-offset-2 hover:underline">{inv.purchaseOrder.poNumber}</Link></>}</p>
          {inv.dueDate && inv.status !== "PAID" && inv.status !== "REJECTED" && <p className={`mt-0.5 text-sm ${over ? "font-medium text-red-700" : "text-gray-500"}`}>{over ? `${over} day${over === 1 ? "" : "s"} overdue` : `Due ${day(inv.dueDate)}`}</p>}
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {(inv.status === "EXCEPTION" || inv.status === "RECEIVED") && (
            <Panel title={problems.length ? "What doesn't match" : "Not checked yet"}>
              <ul className="mt-3 space-y-2">{problems.map((p, k) => <li key={k} className="break-words text-sm text-gray-900">{p.message}</li>)}</ul>
              <p className="mt-3 text-sm text-gray-600">
                {waitsForGoods && inv.purchaseOrder ? <>If the goods have arrived, <Link href={`/dashboard/purchase-orders/${inv.purchaseOrder.id}`} className="text-brand underline underline-offset-2">record the delivery</Link> and this is checked again by itself. </> : null}
                {codes.has("SUPPLIER_NOT_ACTIVE") && <>It&apos;s checked again by itself if <Link href={`/dashboard/suppliers/${inv.supplier.id}`} className="text-brand underline underline-offset-2">{inv.supplier.name}</Link> is approved. </>}
                {!admin && "Only an Admin can approve it as it is."}{admin && refused && `${refused}.`}
              </p>
              <div className="mt-4 flex flex-wrap items-start gap-2.5">
                <CheckAgain id={inv.id} />
                {admin && !refused && inv.status === "EXCEPTION" && <OverrideInvoice id={inv.id} />}
                <RejectInvoice id={inv.id} number={inv.invoiceNumber} tells={tells} />
              </div>
            </Panel>
          )}
          {inv.status === "MATCHED" && (
            <Panel title={refused ? "Waiting for approval" : "Approve for payment?"}>
              <p className="mt-1 text-sm text-gray-600">{refused ? `${refused}.` : "The price, quantity and total agree with the order and what was delivered."}</p>
              {verdict?.allowed && verdict.selfApproval && <p className="mt-2 text-sm text-amber-900">You entered this invoice yourself. Nobody else can approve it, so your approval is recorded as a self-approval.</p>}
              {notes.length > 0 && <ul className="mt-3 space-y-2">{notes.map((n, k) => <li key={k} className="break-words text-sm text-amber-900">{n.message}</li>)}</ul>}
              <div className="mt-4 flex flex-wrap items-start gap-2.5">
                {!refused && <ApproveInvoice id={inv.id} />}
                <RejectInvoice id={inv.id} number={inv.invoiceNumber} tells={tells} />
              </div>
            </Panel>
          )}
          {inv.status === "APPROVED" && (
            <Panel title="Has it been paid?">
              <p className="mt-1 text-sm text-gray-600">Pay it from your bank or accounts system, then record it here. Veltriance doesn&apos;t move money.</p>
              {inv.supplier.status !== "ACTIVE" && <p className="mt-2 text-sm font-medium text-red-700">{inv.supplier.name} is no longer an approved supplier. Check before paying.</p>}
              {notes.length > 0 && <ul className="mt-3 space-y-2">{notes.map((n, k) => <li key={k} className="break-words text-sm text-amber-900">{n.message}</li>)}</ul>}
              <PayInvoice id={inv.id} tells={tells} />
            </Panel>
          )}

          <section>
            <Heading>{inv.lines.length === 1 ? "1 item" : `${inv.lines.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {(match?.lines ?? inv.lines.map(l => ({ description: l.description, ordered: null, received: null, invoicedBefore: 0, invoicedNow: Number(l.quantity), poUnitPrice: null, invoiceUnitPrice: Number(l.unitPrice), ok: true }))).map((l, k) => (
                <li key={k} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                    <p className={`mt-0.5 text-sm ${l.ok ? "text-gray-500" : "text-red-700"}`}>{l.ordered === null ? (match ? "Not on the order" : "") : [`Ordered ${l.ordered}`, `delivered ${l.received}`, l.invoicedBefore > 0 && `already billed ${l.invoicedBefore}`].filter(Boolean).join(", ")}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-gray-900">{money(l.invoicedNow * l.invoiceUnitPrice, cur)}</p>
                    <p className="mt-0.5 text-sm text-gray-500">{l.invoicedNow} × {money(l.invoiceUnitPrice, cur)}</p>
                    {l.poUnitPrice !== null && l.poUnitPrice !== l.invoiceUnitPrice && <p className={`mt-0.5 text-sm ${l.ok ? "text-amber-800" : "text-red-700"}`}>Order price {money(l.poUnitPrice, cur)}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-right text-sm">
              {tax > 0 && <><dt className="text-gray-500">Before tax</dt><dd className="text-gray-700">{money(Number(inv.subtotal), cur)}</dd><dt className="text-gray-500">Tax</dt><dd className="text-gray-700">{money(tax, cur)}</dd></>}
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{money(Number(inv.totalAmount), cur)}</dd>
            </dl>
          </section>

          <section>
            <Heading>Details</Heading>
            <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {([["Invoice date", day(inv.invoiceDate)], ["Due", inv.dueDate && day(inv.dueDate)], ["Our reference", inv.internalNumber], ["Approval note", inv.approvedById ? inv.approvalNote : null], ["Notes", inv.notes]] as [string, string | null][]).filter(([, x]) => x).map(([k, x]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-900">{x}</dd></div>)}
            </dl>
          </section>
          {inv.status === "APPROVED" && admin && <RejectInvoice id={inv.id} number={inv.invoiceNumber} tells={tells} approved />}
        </div>

        <aside className={`space-y-10 lg:order-none ${undecided || inv.status === "APPROVED" ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={invoiceJourney(v)} /></section>
          <div className="hidden lg:block"><ActivityLog entity="INVOICE" entityId={inv.id} title="Activity" /></div>
        </aside>
      </div>
    </div>
  );
}
