import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/supabase/server";
import { TopNav } from "@/components/TopNav";
import { createClient } from "@/lib/supabase/server";
import { ImpersonationBanner } from "@/components/ImpersonationBanner";
import { GlobalSearch } from "@/components/GlobalSearch";
import { PageAgent } from "@/components/PageAgent";
import { activeModules, isLicenseExpired } from "@/lib/licensing";
import { trialDaysLeft, TRIAL_PLAN } from "@/lib/trial";
import { planLabel, type LicenseModuleKey } from "@/lib/license-catalog";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const result = await getCurrentUser();

  if (!result || !result.profile) {
    const supabase = await createClient();
    await supabase.auth.signOut();
    redirect("/login");
  }

  if (!result.profile.onboardingComplete && !result.impersonating) {
    redirect("/onboarding");
  }

  const org = result.organization;
  const modules = activeModules(org) as LicenseModuleKey[];
  const expired = isLicenseExpired(org);
  const trialOver = expired && org.plan === TRIAL_PLAN;
  const daysLeft = trialDaysLeft(org);

  return (
    <div className="flex min-h-screen flex-col bg-canvas print:bg-white">
      <GlobalSearch />
      {result.impersonating && (
        <ImpersonationBanner
          userName={result.profile.name}
          userRole={result.profile.role}
          adminName={result.impersonating.realAdmin.name}
        />
      )}
      <TopNav
        role={result.profile.role}
        name={result.profile.name}
        email={result.profile.email}
        organizationName={result.organization.name}
        modules={modules}
        planName={planLabel(org.plan)}
      />
      {daysLeft !== null && (
        <p className="border-b border-gray-200 bg-brand-soft px-4 py-2 text-center text-sm text-ink print:hidden">
          Free trial: {daysLeft === 1 ? "last day" : `${daysLeft} days left`}. To keep using Veltriance afterwards, contact{" "}
          <a href="mailto:info@veltriance.com" className="font-medium text-brand underline">info@veltriance.com</a>.
        </p>
      )}
      <main className="flex-1 min-w-0">
        {expired ? (
          <div className="p-8 max-w-xl">
            <h1 className="text-xl font-semibold text-gray-900">{trialOver ? "Your trial has ended" : "Your license has expired"}</h1>
            <p className="text-sm text-gray-500 mt-2">
              Access to {result.organization.name}&apos;s workspace is paused. Your data is safe —
              {trialOver
                ? <>contact <a href="mailto:info@veltriance.com" className="font-medium text-brand underline">info@veltriance.com</a> to continue where you left off.</>
                : "contact your account manager to renew and pick up where you left off."}
            </p>
          </div>
        ) : children}
      </main>
      <PageAgent />
    </div>
  );
}
