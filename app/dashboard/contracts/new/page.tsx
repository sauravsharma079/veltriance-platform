import { notFound, redirect } from "next/navigation";
import { NewContract } from "@/components/ContractActions";
import { currenciesFor } from "@/lib/direct-order-options";
import { workspaceCurrency } from "@/lib/intake/assist";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function NewContractPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "CONTRACTS")) notFound();
  const [currency, suppliers] = await Promise.all([
    workspaceCurrency(organization.id),
    prisma.supplier.findMany({ where: { organizationId: organization.id, status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, status: true } }),
  ]);
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">New contract</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Start with who it&apos;s with and what it covers. The wording comes next.</p>
      <NewContract currency={currency} agents={hasModule(organization, "AGENTS")} choices={{ currencies: currenciesFor(currency), suppliers: suppliers.map(s => ({ id: s.id, name: s.name, ready: s.status === "ACTIVE" })) }} />
    </div>
  );
}
