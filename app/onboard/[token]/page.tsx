import type { Metadata } from "next";
import { OnboardingForm } from "@/components/OnboardingForm";
import { supplierByPortalToken } from "@/lib/vendor-portal";

export const metadata: Metadata = { title: "Supplier onboarding", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** A supplier's own page, opened from the link in their email. The link is the key, so nobody signs in. */
export default async function OnboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, s = await supplierByPortalToken(token).catch(() => null), url = `/api/public/onboarding/${encodeURIComponent(token)}`;
  return (
    <div className="min-h-screen bg-canvas">
      <div className="mx-auto max-w-3xl px-5 py-10">
        {s && <header className="mb-8"><p className="text-sm text-gray-600">{s.organization.name}</p><h1 className="mt-1 break-words text-2xl font-semibold text-gray-900">Supplier details for {s.name}</h1>{s.status === "PENDING_APPROVAL" && <p className="mt-1 max-w-[60ch] text-sm text-gray-600">Save each section as you go. You can stop and come back with the same link.</p>}</header>}
        <OnboardingForm url={url} upload={`${url}/documents`} own gone={<><h1 className="text-2xl font-semibold text-gray-900">This link doesn&apos;t work any more</h1><p className="mt-2 text-sm text-gray-600">It may have been replaced by a newer one. Use the latest email you received, or ask the sender for a new link.</p></>} />
        <p className="mt-10 text-xs text-gray-500">Secured by Ocriwa</p>
      </div>
    </div>
  );
}
