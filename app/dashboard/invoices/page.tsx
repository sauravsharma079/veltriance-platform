import type { InvoiceStatus, Prisma } from "@prisma/client";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { InvoiceRules } from "@/components/InvoiceActions";
import { InvoiceStatusPill } from "@/components/StatusPill";
import { fileReader } from "@/lib/agents/llm";
import { ago, day, money } from "@/lib/format";
import { daysOverdue } from "@/lib/invoice-rules";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { withSite } from "@/lib/supplier-sites";
import { getCurrentUser } from "@/lib/supabase/server";

const LIMIT = 100;
const VIEWS: { key: string; label: string; empty: string; statuses?: InvoiceStatus[]; late?: boolean }[] = [
  { key: "all", label: "All", empty: "No invoices yet. Suppliers can send them from their portal, or you can enter one." },
  { key: "fix", label: "To sort out", empty: "Nothing to sort out.", statuses: ["EXCEPTION", "RECEIVED"] },
  { key: "approve", label: "To approve", empty: "Nothing to approve.", statuses: ["MATCHED"] },
  { key: "pay", label: "To pay", empty: "Nothing to pay.", statuses: ["APPROVED"] },
  { key: "late", label: "Overdue", empty: "Nothing is overdue.", statuses: ["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"], late: true },
  { key: "paid", label: "Paid", empty: "Nothing has been paid yet.", statuses: ["PAID"] },
  { key: "rejected", label: "Rejected", empty: "Nothing has been rejected.", statuses: ["REJECTED"] },
];

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "INVOICING")) notFound();
  const view = VIEWS.find(v => v.key === q.view) ?? VIEWS[0];
  const now = new Date(), today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const where = (v: (typeof VIEWS)[number]): Prisma.InvoiceWhereInput => ({ organizationId: organization.id, ...(v.statuses && { status: { in: v.statuses } }), ...(v.late && { dueDate: { lt: today } }) });

  const [rows, statuses, late] = await Promise.all([
    prisma.invoice.findMany({ where: where(view), orderBy: view.key === "pay" || view.late ? [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] : { createdAt: "desc" }, take: LIMIT, select: { id: true, invoiceNumber: true, status: true, currency: true, totalAmount: true, createdAt: true, dueDate: true, paidAt: true, supplier: { select: { name: true } }, site: { select: { name: true } }, purchaseOrder: { select: { poNumber: true, site: { select: { name: true } } } } } }),
    prisma.invoice.groupBy({ by: ["status"], where: { organizationId: organization.id }, _count: true }),
    prisma.invoice.count({ where: where(VIEWS[4]) }),
  ]);
  const count = (v: (typeof VIEWS)[number]) => v.late ? late : statuses.reduce((s, c) => (!v.statuses || v.statuses.includes(c.status) ? s + c._count : s), 0);

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-gray-900">Invoices</h1>
        <Link href="/dashboard/invoices/new" className="inline-flex h-9 items-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Enter an invoice</Link>
      </header>

      <nav aria-label="Filter by status" className="-mx-4 mt-5 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
        {VIEWS.map(v => { const on = v === view; return <Link key={v.key} href={v.key === "all" ? "/dashboard/invoices" : `/dashboard/invoices?view=${v.key}`} aria-current={on ? "true" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${on ? "bg-brand-tint text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{v.label}<span className={on ? "text-brand" : "text-gray-400"}>{count(v)}</span></Link>; })}
      </nav>

      {rows.length === 0 ? <p className="mt-4 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{view.empty}</p> : (
        <ul className="mt-4 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
          {rows.map(i => {
            const over = daysOverdue(i, now);
            return (
              <li key={i.id}>
                <Link href={`/dashboard/invoices/${i.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-soft md:grid-cols-[minmax(0,1fr)_15rem_9rem]">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-gray-900">{withSite(i.supplier.name, i.site ?? i.purchaseOrder?.site)}</span>
                    <span className="block truncate text-xs text-gray-500">{[i.invoiceNumber, i.purchaseOrder?.poNumber].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="order-last col-span-2 flex items-center gap-2.5 md:order-none md:col-span-1"><InvoiceStatusPill status={i.status} />{over > 0 && <span className="text-xs font-medium text-red-700">{over} day{over === 1 ? "" : "s"} overdue</span>}</span>
                  <span className="text-right"><span className="block text-sm text-gray-900">{money(Number(i.totalAmount), i.currency)}</span><span className="block text-xs text-gray-500">{i.status === "PAID" && i.paidAt ? `Paid ${day(i.paidAt)}` : i.dueDate && i.status !== "REJECTED" ? `Due ${day(i.dueDate)}` : ago(i.createdAt, now)}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {count(view) > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {count(view)}. Use search to find another.</p>}
      <InvoiceRules canEdit={profile.role === "ADMIN"} start={{ pricePct: organization.matchPriceTolerancePct, qtyPct: organization.matchQtyTolerancePct, autoApprove: organization.invoiceAutoApprove, aiRead: organization.invoiceAiRead }} reader={fileReader()?.label ?? null} />
    </div>
  );
}
