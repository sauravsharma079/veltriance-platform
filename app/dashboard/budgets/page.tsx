import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Budgets } from "@/components/controls/Budgets";
import { budgetsWithUsage } from "@/lib/budget";
import { workspaceCurrency } from "@/lib/intake/assist";
import { listValues } from "@/lib/list-values";
import { hasModule } from "@/lib/licensing";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Budgets" };
const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function BudgetsPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization: org } = result, admin = profile.role === "ADMIN";
  if ((!admin && profile.role !== "PROCUREMENT") || !hasModule(org, "INTAKE_TO_PO")) notFound();
  const [budgets, lists, currency] = await Promise.all([budgetsWithUsage(org.id), listValues(org.id), workspaceCurrency(org.id)]), now = new Date();
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Budgets</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Every request is checked against the budgets that cover it when it&apos;s submitted. A request counts from then on, and its order takes its place once it&apos;s raised.{!admin && " Only an Admin can change budgets."}</p>
      <div className="max-w-4xl">
        <Budgets canEdit={admin} currency={currency} {...lists} rows={budgets.map(b => ({
          id: b.id, name: b.name, amount: b.amount, currency: b.currency, department: b.department, costCenter: b.costCenter, category: b.category, warnPct: b.warnPct, hardStop: b.hardStop, active: b.active,
          first: b.startDate.toISOString().slice(0, 10), last: b.endDate.toISOString().slice(0, 10), dates: `${date(b.startDate)} to ${date(b.endDate)}`, when: b.endDate < now ? "ended" as const : b.startDate > now ? "later" as const : "now" as const,
          requested: b.requested, ordered: b.ordered, committed: b.committed, remaining: b.remaining, pct: b.pct,
        }))} />
        <p className="mt-6 max-w-[72ch] text-sm text-gray-600">Only purchases in a budget&apos;s own currency count. Budgets check requests, so they don&apos;t stop an order Procurement creates directly, or an increase to an order already placed. Both still count, but a direct order only counts towards budgets that cover everything.</p>
      </div>
    </div>
  );
}
