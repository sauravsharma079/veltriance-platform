import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { supplierAccess } from "@/lib/supplier-access";
import { ownChange } from "@/lib/supplier-rules";
import { askForSecondApproval } from "@/lib/supplier-approval";

/** Whoever entered the bank details or changed the contact email asks a colleague to approve the supplier, since they can't. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "manage", null);
  if ("error" in a) return a.error;
  const s = a.supplier, why = ownChange(s, a.profile.id);
  if (s.status !== "PENDING_APPROVAL" || !why) return NextResponse.json({ error: "This supplier isn't waiting for a colleague of yours any more. Reload the page to see where they stand." }, { status: 422 });
  try {
    const { asked, found } = await askForSecondApproval({ organizationId: a.org.id, orgName: a.org.name, supplier: s, asker: a.profile, why, origin: new URL(req.url).origin });
    if (found === 0) return NextResponse.json({ error: "Nobody else here can approve suppliers yet. An Admin can add someone to Procurement first." }, { status: 422 });
    if (asked.length === 0) return NextResponse.json({ error: "The email didn't go out. Try again later, or tell a colleague yourself." }, { status: 502 });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: s.id, entityLabel: s.name, details: { fields: [`a colleague's approval requested from ${asked.join(", ")}`] } });
    return NextResponse.json({ asked });
  } catch (e) { return failed("suppliers/[id]/approval-request POST", e); }
}
