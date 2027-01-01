import { notFound, redirect } from "next/navigation";
import { ChooseOrder, NewInvoice } from "@/components/InvoiceActions";
import { readCode, withCodes } from "@/lib/account-codes";
import { chartsFor } from "@/lib/account-codes-server";
import { fileReader } from "@/lib/agents/llm";
import { invoiceableSummary } from "@/lib/invoicing";
import { hasModule } from "@/lib/licensing";
import { payBook } from "@/lib/payee";
import { prisma } from "@/lib/prisma";
import { holdText } from "@/lib/site-bank";
import { getCurrentUser } from "@/lib/supabase/server";

const BILLABLE = ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"] as const;

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ po?: string }> }) {
  const [{ po: chosen }, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "INVOICING")) notFound();

  const mine = { organizationId: organization.id, status: { in: [...BILLABLE] } };
  const [orders, order] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: mine, orderBy: { createdAt: "desc" }, take: 200,
      select: { id: true, poNumber: true, supplier: { select: { name: true } }, lineItems: { select: { receivedQty: true, invoiceLines: { where: { invoice: { status: { not: "REJECTED" } } }, select: { quantity: true } } } } },
    }),
    chosen ? prisma.purchaseOrder.findFirst({ where: { ...mine, id: chosen }, select: { id: true, supplierId: true, siteId: true, supplier: { select: { name: true } } } }) : null,
  ]);
  const [summary, charts, book] = order ? await Promise.all([invoiceableSummary(order.id), chartsFor(organization.id, true), order.supplierId ? payBook(order.supplierId) : null]) : [null, [], null];
  const paid = (id: string) => { const p = book!.to(id); return p.kind === "account" ? `Paid into ${p.site ? "its own account" : "the supplier's account"}: ${p.account.text}` : p.kind === "hold" ? `${holdText(p).slice(0, -1)}, so it will be held.` : "Paid into the supplier's account"; };
  const codeOf = (id: string) => readCode(charts, withCodes(charts, summary?.po.lineItems.find(l => l.id === id), summary?.po.chartOfAccountId) ?? {})?.words ?? null;
  const options = orders.map(o => ({ id: o.id, label: `${o.poNumber}, ${o.supplier?.name ?? "no supplier"}`, ready: o.lineItems.some(l => Number(l.receivedQty) > l.invoiceLines.reduce((s, x) => s + Number(x.quantity), 0)) }));
  if (summary && !options.some(o => o.id === order!.id)) options.unshift({ id: order!.id, label: `${summary.po.poNumber}, ${order!.supplier?.name ?? "no supplier"}`, ready: true });

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Enter an invoice</h1>
      <p className="mt-1 max-w-[68ch] text-sm text-gray-600">Copy the figures exactly as the supplier wrote them. They&apos;re checked against the order and what was delivered as soon as you save.</p>
      <div className="mt-6 max-w-3xl space-y-8">
        {options.length === 0 ? <p className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">There are no orders to invoice yet. An order can be invoiced once it has been sent.</p> : <ChooseOrder options={options} chosen={order?.id ?? ""} />}
        {summary && <NewInvoice key={summary.po.id} poId={summary.po.id} currency={summary.po.currency} terms={summary.po.paymentTerms} lines={summary.lines.map(l => ({ ...l, code: codeOf(l.id) }))} sites={(book?.sites ?? []).map(s => ({ id: s.id, name: s.name, paid: paid(s.id) }))} usual={book?.from(null, order!.siteId)?.id ?? ""} reader={organization.invoiceAiRead ? fileReader()?.label ?? null : null} />}
      </div>
    </div>
  );
}
