import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { IntakeAssistant } from "@/components/IntakeAssistant";
import { hasModule } from "@/lib/licensing";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "New request" };

export default async function IntakePage({ searchParams }: { searchParams: Promise<{ say?: string | string[] }> }) {
  const [{ say }, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  if (!hasModule(result.organization, "INTAKE_TO_PO")) return <p className="p-8 text-sm text-gray-600">Purchase requests aren&apos;t included in your plan. Ask your Admin about adding them.</p>;
  return <IntakeAssistant userId={result.profile.id} say={typeof say === "string" ? say.slice(0, 4000) : undefined} />;
}
