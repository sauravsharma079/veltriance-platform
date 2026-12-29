import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";
import { purchaseOrderScope } from "@/lib/permissions";
import { problem } from "@/lib/errors";
import { moduleGuard } from "@/lib/licensing";
import { logAudit } from "@/lib/audit";
import { withNumber } from "@/lib/numbering";
import { vendorReadiness } from "@/lib/vendors";
import { failed } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const limit = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get("limit") ?? "200") || 200, 1), 500);
    const scope = await purchaseOrderScope(user.id, org.id);
    if (!scope) return NextResponse.json({ purchaseOrders: [] });
    const purchaseOrders = await prisma.purchaseOrder.findMany({
      where: { organizationId: org.id, ...scope },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        supplier: { select: { name: true, code: true, contactEmail: true } },
        requisition: { select: { requisitionNumber: true, title: true } },
        lineItems: { select: { glAccount: true, lineTotal: true, description: true } },
      },
    });
    // Normalize field names for both dashboard and list page
    const normalized = purchaseOrders.map(po => ({
      ...po,
      totalAmount: Number(po.totalAmount),
      subtotal: Number(po.subtotal),
      taxAmount: Number(po.taxAmount),
      deliveryAddress: po.deliveryAddress ?? null,
    }));
    return NextResponse.json({ purchaseOrders: normalized });
  } catch (e) { return failed("purchase-orders GET", e); }
}

const lineSchema = z.object({
  description: z.string().trim().min(1).max(300),
  quantity: z.number().positive().max(1e9),
  unitPrice: z.number().min(0).max(1e9),
  glAccount: z.string().trim().max(60).optional(),
});
const createSchema = z.object({
  requisitionId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  supplierEmail: z.string().trim().max(500).optional(), // the cXML endpoint URL when routingMethod is CXML
  routingMethod: z.enum(["EMAIL", "MANUAL", "CXML"]).default("EMAIL"),
  currency: z.string().trim().length(3).default("USD"),
  paymentTerms: z.string().trim().max(120).optional(),
  deliveryAddress: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  expectedDelivery: z.string().date().optional(),
  lineItems: z.array(lineSchema).min(1, "Add at least one line item").max(200),
});

/**
 * Creates a PO directly, outside the requisition flow — for a standing order, a direct negotiation, or
 * any purchase that doesn't start as a requisition. Always a DRAFT: unlike a PO raised automatically on
 * approval, a manually entered one is reviewed and sent deliberately (the PO detail page's Send button).
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const profile = await prisma.user.findFirst({ where: { authId: user.id, organizationId: org.id }, select: { id: true, name: true, role: true } });
    if (!profile) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
    { const blocked = moduleGuard(org, "INTAKE_TO_PO"); if (blocked) return blocked; }

    const parsed = createSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data;

    let requisition: { id: string; requisitionNumber: string } | null = null;
    if (d.requisitionId) {
      const found = await prisma.requisition.findFirst({ where: { id: d.requisitionId, organizationId: org.id, status: "APPROVED" }, select: { id: true, requisitionNumber: true, requireSourcing: true, sourcingEventId: true } });
      if (!found) return NextResponse.json({ error: "That requisition isn't approved and waiting for a PO" }, { status: 422 });
      if (found.requireSourcing && !found.sourcingEventId) return NextResponse.json({ error: "This requisition is going out for competitive quotes — a PO can't be raised for it directly" }, { status: 422 });
      requisition = found;
    }

    let supplier: { id: string; name: string; status: string; onboardingStage: string | null; contactEmail: string | null; paymentTerms: string | null } | null = null;
    if (d.supplierId) {
      supplier = await prisma.supplier.findFirst({ where: { id: d.supplierId, organizationId: org.id }, select: { id: true, name: true, status: true, onboardingStage: true, contactEmail: true, paymentTerms: true } });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 422 });
      const ready = vendorReadiness(supplier);
      if (ready.ready === false) return NextResponse.json({ error: ready.reason }, { status: 422 });
    }
    if (d.routingMethod === "CXML" && d.supplierEmail && !/^https?:\/\//i.test(d.supplierEmail)) return NextResponse.json({ error: "The cXML endpoint must be a full http(s) URL" }, { status: 422 });
    if (d.routingMethod === "EMAIL" && d.supplierEmail && !z.string().email().safeParse(d.supplierEmail).success) return NextResponse.json({ error: "That doesn't look like a valid email address" }, { status: 422 });

    const lines = d.lineItems.map(li => ({ ...li, lineTotal: Math.round(li.quantity * li.unitPrice * 100) / 100 }));
    const totalAmount = Math.round(lines.reduce((s, l) => s + l.lineTotal * 100, 0)) / 100;

    const po = await withNumber("ORDER", org.id, poNumber => prisma.purchaseOrder.create({
      data: {
        organizationId: org.id, poNumber, createdById: profile.id,
        requisitionId: requisition?.id, supplierId: supplier?.id, status: "DRAFT",
        routingMethod: d.routingMethod, currency: d.currency.toUpperCase(),
        subtotal: totalAmount, taxAmount: 0, totalAmount,
        supplierEmail: d.routingMethod === "CXML" ? undefined : (d.supplierEmail || supplier?.contactEmail || undefined),
        cxmlEndpoint: d.routingMethod === "CXML" ? d.supplierEmail : undefined,
        paymentTerms: d.paymentTerms || supplier?.paymentTerms || undefined,
        deliveryAddress: d.deliveryAddress || undefined, notes: d.notes || undefined,
        expectedDelivery: d.expectedDelivery ? new Date(d.expectedDelivery) : undefined,
        lineItems: { create: lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, glAccount: l.glAccount, supplierId: supplier?.id })) },
      },
      include: { supplier: { select: { id: true, name: true, contactEmail: true, contactName: true } }, requisition: { select: { requisitionNumber: true, title: true } }, lineItems: true },
    }));
    await logAudit({ organizationId: org.id, userId: profile.id, userName: profile.name, action: "CREATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { manual: true, ...(requisition && { fromRequisition: requisition.requisitionNumber }) } });
    return NextResponse.json({ purchaseOrder: po }, { status: 201 });
  } catch (e) {
    return failed("purchase-orders POST", e, "Could not create the purchase order");
  }
}
