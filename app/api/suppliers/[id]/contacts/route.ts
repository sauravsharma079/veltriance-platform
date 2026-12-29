import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { supplierAccess } from "@/lib/supplier-access";
import { problem } from "@/lib/errors";

type Ctx = { params: Promise<{ id: string }> };

const contactSchema = z.object({
  name: z.string().trim().min(1).max(200),
  title: z.string().max(200).optional(),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().max(50).optional(),
  department: z.string().max(200).optional(),
  isPrimary: z.boolean().default(false),
});

// A contact can sign in to the supplier portal, so adding or removing one changes who has access and is recorded.
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const a = await supplierAccess(id, "manage", null);
  if ("error" in a) return a.error;
  const parsed = contactSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const wrong = await supplierSideProblem(a.org.id, [parsed.data.email]);
  if (wrong) return NextResponse.json({ error: wrong }, { status: 422 });
  if (parsed.data.isPrimary) await prisma.supplierContact.updateMany({ where: { supplierId: id }, data: { isPrimary: false } });
  const contact = await prisma.supplierContact.create({ data: { ...parsed.data, supplierId: id } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: a.supplier.name, details: { contactAdded: contact.email } });
  return NextResponse.json({ contact }, { status: 201 });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const a = await supplierAccess(id, "manage", null);
  if ("error" in a) return a.error;
  const contactId = (await req.json().catch(() => null))?.contactId;
  const contact = typeof contactId === "string" ? await prisma.supplierContact.findFirst({ where: { id: contactId, supplierId: id } }) : null;
  if (!contact) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await prisma.supplierContact.deleteMany({ where: { id: contact.id, supplierId: id } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: a.supplier.name, details: { contactRemoved: contact.email } });
  return NextResponse.json({ success: true });
}
