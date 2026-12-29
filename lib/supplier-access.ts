import { NextResponse } from "next/server";
import { orgAccess } from "@/lib/org-access";
import { canEditSupplier } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { supplierRights } from "@/lib/supplier-rules";
import type { LicenseModuleKey } from "@/lib/license-catalog";

/** Signed in, member of this workspace, PROCUREMENT or ADMIN, and the org holds the SUPPLIER_RISK module. */
export const onboardingAccess = () => orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });

/** The caller, the supplier, and proof they're allowed to do `need` with it. See supplierRights for what each level means. */
export async function supplierAccess(id: string, need: "manage" | "edit" | "work" | "insight", module: LicenseModuleKey | null = "SUPPLIER_RISK") {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"], ...(module && { module }) });
  if ("error" in a) return { error: a.error! };
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id } });
  if (!supplier) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const rights = supplierRights(a.profile, supplier, await canEditSupplier(a.profile, supplier));
  if (!rights[need]) return { error: NextResponse.json({ error: "You don't have permission to do this for this supplier" }, { status: 403 }) };
  return { org: a.org, profile: a.profile, supplier, rights };
}
