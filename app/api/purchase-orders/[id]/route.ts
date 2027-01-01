import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { moduleGuard } from "@/lib/licensing";
import { logAudit } from "@/lib/audit";
import { getMemberOrganization } from "@/lib/tenant";
import { purchaseOrderScope } from "@/lib/permissions";
import { isDirect, isOver, WITH_APPROVAL } from "@/lib/order-approval";
import { problem } from "@/lib/errors";
import { failed } from "@/lib/api-error";
import { LINE_ORDER } from "@/lib/lines";
import { orderDetails } from "@/lib/supplier-sites";
import { pickSite } from "@/lib/supplier-sites-server";

export async function GET(_: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });

    const scope = await purchaseOrderScope(user.id, org.id);
    if (!scope) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const po = await prisma.purchaseOrder.findFirst({
      where: { id, organizationId: org.id, ...scope },
      include: {
        supplier: { select: { id: true, name: true, contactEmail: true, contactName: true } },
        site: { select: { name: true, isMain: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true, contactName: true, contactEmail: true, contactPhone: true } },
        organization: { select: { name: true } },
        lineItems: { orderBy: LINE_ORDER },
        requisition: { select: { requisitionNumber: true, title: true } },
        createdBy: { select: { name: true, email: true } },
        chartOfAccount: { select: { name: true, code: true } },
      },
    });
    if (!po) return NextResponse.json({ error: "Not found" }, { status: 404 });

    // Map to exact shape the page expects
    const purchaseOrder = {
      ...po,
      taxAmount: String(po.taxAmount),
      subtotal: String(po.subtotal),
      totalAmount: String(po.totalAmount),
      // Fall back to the supplier's contact email when no PO-specific one is set
      supplierEmail: po.supplierEmail ?? po.site?.contactEmail ?? po.supplier?.contactEmail ?? null,
      // lineItems with string amounts
      lineItems: po.lineItems.map(li => ({
        ...li,
        quantity: String(li.quantity),
        unitPrice: String(li.unitPrice),
        lineTotal: String(li.lineTotal),
      })),
    };

    return NextResponse.json({ purchaseOrder });
  } catch (e) {
    return failed("purchase-orders/[id] GET", e);
  }
}

const patchSchema = z.object({
  supplierId: z.string().min(1).optional(),
  siteId: z.string().max(64).nullish(),
  supplierEmail: z.string().email().nullable().optional(),
  notes: z.string().nullable().optional(),
  paymentTerms: z.string().nullable().optional(),
  deliveryAddress: z.string().nullable().optional(),
  expectedDelivery: z.string().date().nullable().optional(),
  // Where cXML orders are POSTed; the page saves this right before a cXML send.
  cxmlEndpoint: z.string().url().refine(u => /^https?:\/\//i.test(u), "Must be an http(s) URL").nullable().optional(),
});

/**
 * Edits a DRAFT PO's header (supplier, contact, terms, delivery, cXML endpoint).
 * Status changes are not accepted here — they belong to the send / receive
 * flows — and a PO that has already gone out is amended through the
 * change-order endpoint (/revise) so the supplier is told about it.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const profile = await prisma.user.findFirst({ where: { authId: user.id, organizationId: org.id }, select: { id: true, name: true, role: true } });
    if (!profile) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN")
      return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
    { const blocked = moduleGuard(org, "INTAKE_TO_PO"); if (blocked) return blocked; }

    const parsed = patchSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { siteId: wanted, ...data } = parsed.data;

    const existing = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: org.id }, select: { id: true, poNumber: true, status: true, supplierId: true, siteId: true, deliveryAddress: true, ...WITH_APPROVAL } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (existing.status !== "DRAFT")
      return NextResponse.json({ error: `A ${existing.status} PO can't be edited directly — use a change order instead` }, { status: 422 });

    if (data.supplierId && existing.supplierId && data.supplierId !== existing.supplierId && (isDirect(existing.requisition?.customFieldAnswers) || isOver(existing))) return NextResponse.json({ error: "The supplier is part of what's being approved, so it can't be swapped. Cancel this order and write another" }, { status: 422 });

    // What a newly chosen supplier, or another of their sites, brings with them; anything typed in the same request wins.
    let carried: Prisma.PurchaseOrderUncheckedUpdateInput = {};
    const from = data.supplierId ?? (wanted ? existing.supplierId : null);
    if (wanted && !from) return NextResponse.json({ error: "Choose a supplier first" }, { status: 422 });
    if (from) {
      const supplier = await prisma.supplier.findFirst({ where: { id: from, organizationId: org.id } });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 422 });
      if (supplier.status === "BLOCKED" || supplier.status === "INACTIVE") return NextResponse.json({ error: `${supplier.name} is ${supplier.status.toLowerCase()} and can't be ordered from` }, { status: 422 });
      const other = supplier.id !== existing.supplierId;
      if (other || (wanted && wanted !== existing.siteId)) {
        const picked = await pickSite({ organizationId: org.id, supplierId: supplier.id, siteId: wanted, deliverTo: data.deliveryAddress ?? existing.deliveryAddress });
        if (picked.ok === false) return NextResponse.json({ error: picked.error }, { status: 422 });
        const { paymentTerms, ...details } = orderDetails(supplier, picked.site);
        carried = { ...details, siteId: picked.site?.id ?? null, ...(paymentTerms && { paymentTerms }), ...(other && { lineItems: { updateMany: { where: {}, data: { supplierId: supplier.id, ...(existing.supplierId && { partNumber: null }) } } } }) }; // part numbers were the last supplier's
      }
    }

    const purchaseOrder = await prisma.purchaseOrder.update({
      where: { id },
      data: { ...carried, ...data, ...(data.expectedDelivery !== undefined && { expectedDelivery: data.expectedDelivery ? new Date(data.expectedDelivery) : null }) },
      include: {
        supplier: { select: { id: true, name: true, contactEmail: true, contactName: true } },
        requisition: { select: { requisitionNumber: true, title: true } },
        lineItems: { orderBy: LINE_ORDER },
      },
    });

    await logAudit({
      organizationId: org.id, userId: profile.id, userName: profile.name,
      action: "UPDATED", entity: "PURCHASE_ORDER", entityId: id, entityLabel: existing.poNumber,
      details: { fields: [...Object.keys(data), ...(carried.siteId && !data.supplierId ? ["site"] : [])] },
    });
    return NextResponse.json({ purchaseOrder });
  } catch (e) {
    return failed("purchase-orders/[id] PATCH", e);
  }
}
