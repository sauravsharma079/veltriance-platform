import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccountCodeSection } from "@/components/AccountCodeSection";
import { ActivityLog } from "@/components/ActivityLog";
import { codesOf } from "@/lib/account-codes";
import { chartsFor } from "@/lib/account-codes-server";
import { ApproveInvoice, AttachFile, CheckAgain, OverrideInvoice, PayInvoice, PayTo, RejectInvoice } from "@/components/InvoiceActions";
import { Heading, Panel, Progress } from "@/components/RecordPage";
import { InvoiceStatusPill } from "@/components/StatusPill";
import { day, money } from "@/lib/format";
import type { MatchResult } from "@/lib/invoice-match";
import { daysOverdue, invoiceHeadline, invoiceJourney, mayAttach, UNDECIDED } from "@/lib/invoice-rules";
import { invoiceApprovalVerdict } from "@/lib/invoicing";
import { hasModule } from "@/lib/licensing";
import { payBook } from "@/lib/payee";
import { prisma } from "@/lib/prisma";
import { holdText } from "@/lib/site-bank";
import { getCurrentUser } from "@/lib/supabase/server";
import { withSite } from "@/lib/supplier-sites";
import { openInvoiceFile } from "@/lib/supabase/storage";

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ file?: string }> }) {
  const [{ id }, { file: fileProblem }, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "INVOICING")) notFound();
  const inv = await prisma.invoice.findFirst({
    where: { id, organizationId: organization.id },
    include: { lines: { orderBy: { id: "asc" }, include: { poLine: { select: { glCoaId: true, glCoding: true, glAccount: true } } } }, supplier: { select: { id: true, name: true, status: true, contactEmail: true } }, purchaseOrder: { select: { id: true, poNumber: true, chartOfAccountId: true, siteId: true } }, createdBy: { select: { name: true } } },
  });
  if (!inv) notFound();
  const [approver, verdict, original, charts, book] = await Promise.all([
    inv.approvedById ? prisma.user.findFirst({ where: { id: inv.approvedById, organizationId: organization.id }, select: { name: true } }) : null,
    UNDECIDED.includes(inv.status) ? invoiceApprovalVerdict({ organizationId: organization.id, creatorId: inv.source === "SUPPLIER" ? "" : inv.createdById, approver: profile }) : null,
    inv.filePath ? openInvoiceFile(inv, 600) : null,
    chartsFor(organization.id, true),
    payBook(inv.supplier.id),
  ]);
  const from = book.from(inv.siteId, inv.purchaseOrder?.siteId), to = book.to(from?.id), supplierHref = `/dashboard/suppliers/${inv.supplier.id}`;

  const match = inv.matchResult as unknown as MatchResult | null, admin = profile.role === "ADMIN";
  const problems = match?.issues.filter(i => i.blocking) ?? [], notes = match?.issues.filter(i => !i.blocking) ?? [], codes = new Set(problems.map(p => p.code));
  const v = { ...inv, approvedBy: approver?.name ?? null, problems: problems.length };
  const over = daysOverdue(inv), undecided = UNDECIDED.includes(inv.status), cur = inv.currency, tax = Number(inv.taxAmount);
  const waitsForGoods = codes.has("NOT_RECEIVED") || codes.has("OVER_INVOICED");
  const refused = verdict && verdict.allowed === false ? verdict.reason : null;
  const tells = inv.source === "SUPPLIER" && inv.supplier.contactEmail ? `${inv.supplier.name} is told by email.` : null;

  // Invoices from before each item kept its own code are booked where the order was.
  const coded = inv.lines.map(l => ({ id: l.id, description: l.description, ...(codesOf(l) || l.glAccount ? l : l.poLine) }));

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
          <p className="mt-1 text-sm text-gray-500">From <Link href={`/dashboard/suppliers/${inv.supplier.id}`} className="text-brand underline-offset-2 hover:underline">{withSite(inv.supplier.name, from)}</Link>{inv.purchaseOrder && <>, for <Link href={`/dashboard/purchase-orders/${inv.purchaseOrder.id}`} className="text-brand underline-offset-2 hover:underline">{inv.purchaseOrder.poNumber}</Link></>}</p>
          {inv.dueDate && inv.status !== "PAID" && inv.status !== "REJECTED" && <p className={`mt-0.5 text-sm ${over ? "font-medium text-red-700" : "text-gray-500"}`}>{over ? `${over} day${over === 1 ? "" : "s"} overdue` : `Due ${day(inv.dueDate)}`}</p>}
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {(inv.status === "EXCEPTION" || inv.status === "RECEIVED") && (
            <Panel title={problems.length ? "What doesn't match" : "Not checked yet"}>
              <ul className="mt-3 space-y-2">{problems.map((p, k) => <li key={k} className="break-words text-sm text-gray-900">{p.message}</li>)}</ul>
              <p className="mt-3 text-sm text-gray-600">
                {waitsForGoods && inv.purchaseOrder ? <>If it has arrived, or the work is done, <Link href={`/dashboard/purchase-orders/${inv.purchaseOrder.id}`} className="text-brand underline underline-offset-2">record that on the order</Link> and this is checked again by itself. </> : null}
                {codes.has("SUPPLIER_NOT_ACTIVE") && <>It&apos;s checked again by itself if <Link href={`/dashboard/suppliers/${inv.supplier.id}`} className="text-brand underline underline-offset-2">{inv.supplier.name}</Link> is approved. </>}
                {codes.has("NO_SITE_ACCOUNT") && <>It&apos;s checked again by itself once <Link href={`${supplierHref}#sites`} className="text-brand underline underline-offset-2">their account is approved</Link>. </>}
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
              <p className="mt-1 text-sm text-gray-600">Pay it from your bank or accounts system, then record it here. Ocriwa doesn&apos;t move money.</p>
              {inv.supplier.status !== "ACTIVE" && <p className="mt-2 text-sm font-medium text-red-700">{inv.supplier.name} is no longer an approved supplier. Check before paying.</p>}
              {notes.length > 0 && <ul className="mt-3 space-y-2">{notes.map((n, k) => <li key={k} className="break-words text-sm text-amber-900">{n.message}</li>)}</ul>}
              {to.kind === "hold" ? <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Don&apos;t pay it yet. {holdText(to)} <Link href={`${supplierHref}#sites`} className="font-medium underline underline-offset-2">Open their sites</Link></p> : (
                <>
                  {to.kind === "account" ? <PayTo id={inv.id} text={to.account.text} whose={to.site ? `${to.site}'s own account` : "the supplier's own account"} open={inv.supplier.status === "ACTIVE"} /> : <p className="mt-3 text-sm text-gray-600">Their bank account isn&apos;t on file here, so use the one in your accounts system.</p>}
                  {to.kind === "account" && to.waiting && <p className="mt-2 text-sm text-amber-900">Someone has entered a new account for {to.site}. Until it&apos;s approved, this is still the one to pay.</p>}
                  <PayInvoice id={inv.id} tells={tells} account={to.kind === "account" ? to.account.id : "none"} />
                </>
              )}
            </Panel>
          )}

          <section>
            <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
              <Heading>The supplier&apos;s original</Heading>
              {original && <a href={`/api/invoices/${inv.id}/file`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Open in a new tab</a>}
            </div>
            {original ? (
              <div className="mt-3">
                {inv.fileType === "application/pdf"
                  ? <iframe src={`${original}#navpanes=0`} title={`Original of invoice ${inv.invoiceNumber}`} className="hidden h-[34rem] w-full rounded-xl border border-gray-200 bg-white lg:block" />
                  // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link, which the image optimiser would cache
                  : <img src={original} alt={`Original of invoice ${inv.invoiceNumber}`} className="max-h-[34rem] max-w-full rounded-xl border border-gray-200 bg-white object-contain" />}
                <p className="mt-2 break-words text-sm text-gray-500">{inv.fileName}</p>
              </div>
            ) : <p className="mt-1 text-sm text-gray-600">{inv.filePath ? "The file can't be opened right now. Reload the page to try again." : "Not attached, so the figures below can't be compared with what the supplier sent."}</p>}
            {mayAttach({ status: inv.status, hasFile: !!inv.filePath }) && !(inv.filePath && inv.source === "SUPPLIER") && <div className="mt-3"><AttachFile id={inv.id} replace={!!inv.filePath} problem={!inv.filePath && fileProblem ? fileProblem.slice(0, 200) : null} /></div>}
          </section>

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

          <AccountCodeSection on="invoice" id={inv.id} charts={charts} lines={coded} chartId={inv.purchaseOrder?.chartOfAccountId} canChange={inv.status !== "REJECTED"} />

          <section>
            <Heading>Details</Heading>
            <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {([["Invoice date", day(inv.invoiceDate)], ["Due", inv.dueDate && day(inv.dueDate)], ["Paid into", inv.status === "PAID" ? inv.paidInto : null], ["Our reference", inv.internalNumber], ["Approval note", inv.approvedById ? inv.approvalNote : null], ["Notes", inv.notes]] as [string, string | null][]).filter(([, x]) => x).map(([k, x]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-900">{x}</dd></div>)}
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
