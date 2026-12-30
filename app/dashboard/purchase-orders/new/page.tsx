import { redirect } from "next/navigation";
import { NewOrder } from "@/components/DirectOrder";
import { aboutOptions, newOrderOptions } from "@/lib/direct-order-options";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ requisitionId?: string }> }) {
  const [q, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") redirect("/dashboard/purchase-orders");
  const [about, options] = await Promise.all([aboutOptions(organization.id, profile), newOrderOptions(organization.id)]);
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">New order</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Requests raise their own orders. Use this when you already know exactly what to buy and who from.</p>
      <NewOrder options={about} {...options} from={typeof q.requisitionId === "string" ? q.requisitionId : ""} />
    </div>
  );
}
