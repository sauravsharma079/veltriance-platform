import { NextRequest, NextResponse } from "next/server";
import { orgAccess } from "@/lib/org-access";
import { canEditSupplier } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { PRIVATE_FIELDS, editSupplier } from "@/lib/supplier-change";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["REQUESTOR", "APPROVER", "PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const supplier = await prisma.supplier.findFirst({ where: { id: (await ctx.params).id, organizationId: a.org.id }, omit: PRIVATE_FIELDS, include: { contacts: true, assignedUser: { select: { id: true, name: true } } } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ supplier, canEdit: await canEditSupplier(a.profile, supplier) });
}

/** Changes a supplier's details. Approving, blocking and retiring go through /status, which has rules of its own. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "edit", null);
  if ("error" in a) return a.error;
  const body = await req.json().catch(() => null);
  if (body?.status !== undefined || body?.onboardingStage !== undefined) return NextResponse.json({ error: "A supplier's status can't be edited. Approve or block them instead." }, { status: 422 });
  const r = await editSupplier({ organizationId: a.org.id, actor: a.profile, supplier: a.supplier, body, mayEditBank: a.rights.manage });
  return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ supplier: r.supplier });
}
