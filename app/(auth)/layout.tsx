import { Entrance } from "@/components/Entrance";
import { redirect } from "next/navigation";
import { getCurrentOrganization, getCurrentSlug } from "@/lib/tenant";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Only a workspace's own address says whose sign-in page this is. The shared one is for everybody.
  const named = await getCurrentSlug(), org = named ? await getCurrentOrganization() : null;
  if (named && !org) redirect("/workspace-not-found");
  return <Entrance name={org?.name}>{children}</Entrance>;
}
