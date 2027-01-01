import { NextResponse } from "next/server";
import type { LicenseModule } from "@prisma/client";
import { hasModule } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";

/** It builds on the supplier's documents and rating, so it needs both. */
export const hasTprm = (org: { licensedModules: LicenseModule[]; licenseExpiresAt: Date | null }) => hasModule(org, "TPRM") && hasModule(org, "SUPPLIER_RISK");

export async function tprmAccess() {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "TPRM" });
  if ("error" in a) return { error: a.error! };
  return hasModule(a.org, "SUPPLIER_RISK") ? a : { error: NextResponse.json({ error: "Third-party risk needs Supplier Onboarding & Risk in your plan" }, { status: 403 }) };
}
