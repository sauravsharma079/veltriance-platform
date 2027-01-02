import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Policies, type Policy } from "@/components/controls/Policies";
import { TryRequest } from "@/components/controls/TryRequest";
import { limitsFor } from "@/lib/default-route";
import { workspaceCurrency } from "@/lib/intake/assist";
import { listValues } from "@/lib/list-values";
import { hasModule } from "@/lib/licensing";
import { POLICY_TYPES, type PolicyParams, type PolicyType } from "@/lib/policy-words";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Policies" };

export default async function PoliciesPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization: org } = result, admin = profile.role === "ADMIN";
  if ((!admin && profile.role !== "PROCUREMENT") || !hasModule(org, "INTAKE_TO_PO")) notFound();
  const [rules, lists, currency, suppliers] = await Promise.all([
    prisma.policyRule.findMany({ where: { organizationId: org.id, type: { in: POLICY_TYPES } }, orderBy: { createdAt: "asc" }, select: { id: true, type: true, name: true, params: true, active: true } }),
    listValues(org.id), workspaceCurrency(org.id),
    prisma.supplier.findMany({ where: { organizationId: org.id, status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true, status: true, preferred: true } }),
  ]);
  const preferred = await prisma.supplier.count({ where: { organizationId: org.id, status: "ACTIVE", preferred: true } });
  const link = "font-medium text-brand underline-offset-2 hover:underline";
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Policies</h1>
      <p className="mt-1 max-w-[68ch] text-sm text-gray-600">Checked when a purchase request is submitted, on top of your {admin ? <Link href="/settings?tab=rules" className={link}>approval rules</Link> : "approval rules"} and <Link href="/budgets" className={link}>budgets</Link>. An amount only covers requests in its own currency, so add one for each currency you buy in.{!admin && " Only an Admin can change them."}</p>
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <Policies policies={rules.map(r => ({ ...r, type: r.type as PolicyType, params: (r.params ?? {}) as PolicyParams })) satisfies Policy[]} canEdit={admin} categories={lists.categories} currency={currency} sourcing={hasModule(org, "SOURCING")} contracts={hasModule(org, "CONTRACTS")} services={limitsFor(currency).large} preferred={preferred} />
        <aside><TryRequest currency={currency} {...lists} suppliers={suppliers.map(s => ({ id: s.id, name: s.status === "ACTIVE" ? s.name : `${s.name} (not approved yet)` }))} /></aside>
      </div>
    </div>
  );
}
