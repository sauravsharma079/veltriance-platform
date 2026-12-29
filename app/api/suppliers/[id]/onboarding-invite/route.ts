import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { onboardingAccess } from "@/lib/supplier-access";
import { editSupplier } from "@/lib/supplier-change";
import { sendVendorPortalInvite } from "@/lib/vendor-portal";
import { failed } from "@/lib/api-error";

/** Emails a vendor their personal onboarding link, first correcting their address when `email` is given. Any earlier link stops working. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await onboardingAccess();
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const email = (await req.json().catch(() => null))?.email;
  const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (supplier.status !== "PENDING_APPROVAL") return NextResponse.json({ error: supplier.status === "ACTIVE" ? "This supplier is already approved." : `A ${supplier.status.toLowerCase()} supplier can't be onboarded.` }, { status: 422 });
  try {
    if (email !== undefined) {
      if (typeof email !== "string" || !email.trim()) return NextResponse.json({ error: "Fill in the email address" }, { status: 422 });
      const r = await editSupplier({ organizationId: a.org.id, actor: a.profile, supplier, body: { contactEmail: email.trim() }, mayEditBank: false });
      if (r.ok === false) return NextResponse.json({ error: r.error }, { status: r.status });
    }
    const invite = await sendVendorPortalInvite({ supplierId: id, orgName: a.org.name, origin: new URL(req.url).origin, requestedBy: a.profile.name });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: supplier.name, details: { fields: [`onboarding link ${invite.emailed ? "sent" : "could not be sent"} to ${invite.email}`] } });
    return NextResponse.json({ invite });
  } catch (e) {
    return failed("suppliers/[id]/onboarding-invite POST", e, undefined, 422);
  }
}
