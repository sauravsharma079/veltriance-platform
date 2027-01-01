import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { invoicesFor, ordersFor, requireSupplier } from "@/lib/supplier-session";
import { SENT_TO_SUPPLIER } from "@/lib/supplier-view";

export async function GET() {
  const a = await requireSupplier();
  if ("error" in a) return a.error;
  const { supplier, organization, email, sites } = a.s;
  const [pos, invoices] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { ...ordersFor(a.s), ...SENT_TO_SUPPLIER }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, poNumber: true, status: true, currency: true, totalAmount: true, expectedDelivery: true, acknowledgedAt: true, createdAt: true, site: { select: { name: true } } } }),
    prisma.invoice.findMany({ where: invoicesFor(a.s), orderBy: { createdAt: "desc" }, take: 100, select: { id: true, invoiceNumber: true, status: true, currency: true, totalAmount: true, invoiceDate: true, dueDate: true, paidAt: true, paymentReference: true, rejectionReason: true, source: true, filePath: true, purchaseOrder: { select: { poNumber: true } } } }),
  ]);
  // A reason is only shown for an invoice they sent: whoever rejects one of our own isn't told the supplier will read it.
  return NextResponse.json({ supplier: supplier.name, sites: sites?.map(x => x.name) ?? null, buyer: organization.name, email, purchaseOrders: pos, invoices: invoices.map(({ filePath, source, rejectionReason, ...i }) => ({ ...i, rejectionReason: source === "SUPPLIER" ? rejectionReason : null, mine: source === "SUPPLIER", hasFile: !!filePath })) });
}
