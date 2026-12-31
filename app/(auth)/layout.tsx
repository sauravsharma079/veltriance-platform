import { Entrance } from "@/components/Entrance";
import { getCurrentOrganization } from "@/lib/tenant";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  return <Entrance name={(await getCurrentOrganization())?.name}>{children}</Entrance>;
}
