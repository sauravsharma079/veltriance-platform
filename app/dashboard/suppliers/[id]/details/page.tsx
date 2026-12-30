import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { OnboardingForm } from "@/components/OnboardingForm";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Supplier details" };

/** Procurement fills in the onboarding form for a supplier who can't do it themselves. */
export default async function SupplierDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const s = (profile.role === "PROCUREMENT" || profile.role === "ADMIN") && hasModule(organization, "SUPPLIER_RISK") ? await prisma.supplier.findFirst({ where: { id, organizationId: organization.id }, select: { id: true, name: true, status: true } }) : null;
  if (!s) notFound();
  if (s.status !== "PENDING_APPROVAL") redirect(`/dashboard/suppliers/${s.id}`);
  return (
    <div className="max-w-3xl px-4 py-8 md:px-8">
      <Link href={`/dashboard/suppliers/${s.id}`} className="text-sm font-medium text-brand underline-offset-2 hover:underline">Back to {s.name}</Link>
      <h1 className="mt-3 break-words text-2xl font-semibold text-gray-900">Fill in the details for {s.name}</h1>
      <p className="mb-6 mt-1 max-w-[65ch] text-sm text-gray-600">Best left to the supplier. If they can&apos;t do it, enter what they sent you, and confirm the bank account by phone on a number you already know. The history shows that you filled it in, and if you enter bank details, a colleague has to approve this supplier.</p>
      <OnboardingForm url={`/api/suppliers/${s.id}/onboarding`} upload={`/api/suppliers/${s.id}/documents/upload`} own={false} gone={<p className="text-sm text-gray-600">This form isn&apos;t available.</p>} />
    </div>
  );
}
