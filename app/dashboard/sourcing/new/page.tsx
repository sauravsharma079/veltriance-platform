import { notFound, redirect } from "next/navigation";
import { NewSourcing } from "@/components/SourcingActions";
import { currenciesFor } from "@/lib/direct-order-options";
import { workspaceCurrency } from "@/lib/intake/assist";
import { hasModule } from "@/lib/licensing";
import { listValues } from "@/lib/list-values";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function NewSourcingPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "SOURCING")) notFound();
  const [{ categories }, currency] = await Promise.all([listValues(organization.id), workspaceCurrency(organization.id)]);
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Ask for quotes</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Describe what you need once and several suppliers price the same thing, so their quotes can be compared.</p>
      <NewSourcing categories={categories} currency={currency} currencies={currenciesFor(currency)} agents={hasModule(organization, "AGENTS")} />
    </div>
  );
}
