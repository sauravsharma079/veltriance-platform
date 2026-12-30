import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { SupplierUpload } from "@/components/SupplierUpload";
import { getCurrentUser } from "@/lib/supabase/server";
import { otherApprovers } from "@/lib/supplier-approval";
import { TEMPLATE } from "@/lib/supplier-upload";

export const metadata: Metadata = { title: "Upload suppliers" };

export default async function UploadSuppliersPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") notFound();
  const others = await otherApprovers(organization.id, profile.id);
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <Link href="/dashboard/suppliers" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Back to suppliers</Link>
      <h1 className="mt-3 text-2xl font-semibold text-gray-900">Upload suppliers</h1>
      <p className="mt-1 max-w-2xl text-sm text-gray-600">For suppliers you already work with. A colleague approves the list in one go, and then people can order from them without onboarding. For a new supplier, <Link href="/dashboard/suppliers/new" className="text-brand underline-offset-2 hover:underline">add them on their own</Link> instead.</p>
      <SupplierUpload template={TEMPLATE} approvers={others.map(o => o.name)} />
    </div>
  );
}
