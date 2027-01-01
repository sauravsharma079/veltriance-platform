import { NextRequest, NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { invoiceAccess } from "@/lib/invoice-access";
import { payBook } from "@/lib/payee";
import { prisma } from "@/lib/prisma";
import { bankLines } from "@/lib/site-bank";

/** The account an approved invoice is paid into, in full, for whoever is about to pay it. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  const inv = await prisma.invoice.findFirst({ where: { id: (await ctx.params).id, organizationId: a.org.id }, select: { id: true, status: true, siteId: true, supplierId: true, internalNumber: true, invoiceNumber: true, supplier: { select: { status: true } }, purchaseOrder: { select: { siteId: true } } } });
  if (!inv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (inv.status !== "APPROVED") return NextResponse.json({ error: "This invoice isn't waiting to be paid. Reload to see where it stands" }, { status: 422 });
  // Details nobody has approved yet aren't for paying into.
  const book = await payBook(inv.supplierId), full = inv.supplier.status === "ACTIVE" ? book.full(book.from(inv.siteId, inv.purchaseOrder?.siteId)?.id) : null;
  if (!full) return NextResponse.json({ error: "There's no approved account to pay this into" }, { status: 422 });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "VIEWED", entity: "INVOICE", entityId: inv.id, entityLabel: `${inv.internalNumber} (${inv.invoiceNumber})`, details: { bankDetails: true } });
  return NextResponse.json({ lines: Array.isArray(full) ? full : bankLines(full) }, { headers: { "Cache-Control": "no-store" } });
}
