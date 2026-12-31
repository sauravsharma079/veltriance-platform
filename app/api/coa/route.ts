import { NextRequest, NextResponse } from "next/server";
import { chartsFor, usualCoding } from "@/lib/account-codes-server";
import { failed } from "@/lib/api-error";
import { orgAccess } from "@/lib/org-access";

/** The account codes to choose from, and what a category was last booked to. */
export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
    if ("error" in a) return a.error;
    const charts = await chartsFor(a.org.id);
    return NextResponse.json({ charts, usual: await usualCoding(a.org.id, charts, req.nextUrl.searchParams.get("category")?.slice(0, 200)) });
  } catch (e) { return failed("coa GET", e); }
}
