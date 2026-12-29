import { NextRequest, NextResponse } from "next/server";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { PRIVATE_FIELDS } from "@/lib/supplier-change";
import { failed } from "@/lib/api-error";
export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const { org } = a;
    const limit = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get("limit") ?? "200") || 200, 1), 500);
    const suppliers = await prisma.supplier.findMany({
      where: { organizationId: org.id },
      orderBy: [{ preferred: "desc" }, { name: "asc" }],
      take: limit, omit: PRIVATE_FIELDS,
    });
    return NextResponse.json({ suppliers });
  } catch (e) { return failed("admin/suppliers GET", e); }
}
