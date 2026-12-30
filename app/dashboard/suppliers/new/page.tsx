import { redirect } from "next/navigation";
import { NewSupplier } from "@/components/NewSupplier";
import { onboardingStart, remindsItself } from "@/lib/intake/onboarding";
import { hasModule } from "@/lib/licensing";
import { SUPPORTED_COUNTRIES } from "@/lib/onboarding-requirements";
import { prisma } from "@/lib/prisma";
import { nextSteps } from "@/lib/supplier-draft";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function NewSupplierPage({ searchParams }: { searchParams: Promise<{ say?: string | string[] }> }) {
  const [{ say }, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", onboarding = hasModule(organization, "SUPPLIER_RISK");
  const categories = await prisma.lookup.findMany({ where: { organizationId: organization.id, type: "CATEGORY", active: true }, orderBy: { sortOrder: "asc" }, select: { label: true } });
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">{buyer ? "Add a supplier" : "Ask for a supplier"}</h1>
      <p className="mt-1 max-w-2xl text-sm text-gray-600">{onboarding ? "They fill in their own tax, bank and company details. Nobody can order from them until Procurement approves." : "Nobody can order from them until Procurement approves."}</p>
      <NewSupplier buyer={buyer} canInvite={buyer && onboarding} countries={SUPPORTED_COUNTRIES} categories={categories.map(c => c.label)}
        steps={nextSteps({ name: "", email: "", buyer, onboarding, start: onboardingStart(organization, false), reminds: remindsItself(organization) })} say={typeof say === "string" ? say.slice(0, 4000) : undefined} />
    </div>
  );
}
