import { NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { intakeAccess } from "@/lib/intake/access";
import { workspaceCurrency } from "@/lib/intake/assist";

/** What an empty form starts with: the workspace's usual currency, and the person's own department and cost centre. */
export async function GET() {
  try {
    const a = await intakeAccess();
    if (a.error) return a.error;
    return NextResponse.json({ currency: await workspaceCurrency(a.org.id), department: a.profile.department, businessUnit: a.profile.businessUnit, costCenter: a.profile.costCenter });
  } catch (e) { return failed("intake/start GET", e); }
}
