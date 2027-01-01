import { redirect } from "next/navigation";
import { Entrance } from "@/components/Entrance";
import { ProfileForm } from "@/components/ProfileForm";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

/** Where someone who was invited says who they are. What an Admin already filled in is kept and shown. */
export default async function OnboardingPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const { profile: p, organization } = me;
  const departments = await prisma.lookup.findMany({ where: { organizationId: organization.id, type: "DEPARTMENT", active: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { label: true } });
  return (
    <Entrance wide name={organization.name}>
      <h1 className="text-2xl font-semibold text-gray-900">Complete your profile</h1>
      <p className="mt-1 text-sm text-gray-600">Your requests use this to find the right approver. You choose what each purchase is charged to when you make it.</p>
      <ProfileForm departments={departments.map(d => d.label)} now={{ department: p.department ?? "", jobTitle: p.jobTitle ?? "", employeeId: p.employeeId ?? "", businessUnit: p.businessUnit ?? "", country: p.country ?? "", currency: p.currency }} />
    </Entrance>
  );
}
