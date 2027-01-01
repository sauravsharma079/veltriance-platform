import { NextRequest, NextResponse } from "next/server";
import type { Prisma, SupplierSite } from "@prisma/client";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getMemberOrganization } from "@/lib/tenant";
import { purchaseOrderScope } from "@/lib/permissions";
import { problem } from "@/lib/errors";
import { moduleGuard } from "@/lib/licensing";
import { logAudit } from "@/lib/audit";
import { dueDate, endFrom, inOrder, LINE_ORDER, partFrom } from "@/lib/lines";
import { withNumber } from "@/lib/numbering";
import { aboutSchema, writeDirectOrder } from "@/lib/direct-order";
import { money } from "@/lib/format";
import { vendorReadiness } from "@/lib/vendors";
import { CODED_REQUEST, codeFromRequest, copyCode } from "@/lib/account-codes-server";
import type { RequestInput } from "@/lib/intake/submission";
import { failed } from "@/lib/api-error";
import { orderDetails, type Contactable } from "@/lib/supplier-sites";
import { pickSite } from "@/lib/supplier-sites-server";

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
  description: z.string().trim().min(1).max(300), partNumber: z.string().trim().max(100).optional(),
  quantity: z.number("Enter a quantity").positive("Quantities must be more than zero").max(9_999_999),
  unitPrice: z.number("Enter a price").min(0, "Prices can't be below zero").max(9_999_999_999),
  itemType: z.enum(["GOODS", "SERVICES"]).default("GOODS"), pricingType: z.enum(["QUANTITY", "AMOUNT"]).default("QUANTITY"), unit: z.string().trim().max(50).optional(),
  startDate: z.string().date().optional(), endDate: z.string().date().optional(), scope: z.string().trim().max(4000).optional(), // for services
  glAccount: z.string().trim().max(60).optional(),
  glCoaId: z.string().max(64).nullish(), glCoding: z.record(z.string().max(4), z.string().max(200)).nullish(), // only when it differs from the rest of the order
}).refine(l => !l.startDate || !l.endDate || l.endDate >= l.startDate, "The work can't finish before it starts").transform(l => {
  // One fixed price is always for one of something. Goods have no dates.
  const { startDate: from, endDate: to, scope, ...rest } = l, work = l.itemType === "SERVICES", fixed = l.pricingType === "AMOUNT", quantity = fixed ? 1 : l.quantity;
  return { ...rest, quantity, unit: fixed ? undefined : l.unit || undefined, ...(work && { startDate: from, endDate: to ?? endFrom(from ? new Date(from) : null, quantity, fixed ? null : l.unit)?.toISOString().slice(0, 10), scope: scope || undefined }) };
});
const createSchema = z.object({
  requisitionId: z.string().min(1).optional(),
  about: aboutSchema.optional(), // for the approvers, when there is no request yet
  supplierId: z.string().min(1).optional(),
  siteId: z.string().max(64).nullish(), // which of the supplier's sites. Left out, the likeliest one is used
  supplierEmail: z.string().trim().max(500).optional(), // the cXML endpoint URL when routingMethod is CXML
  routingMethod: z.enum(["EMAIL", "MANUAL", "CXML"]).default("EMAIL"),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"),
  paymentTerms: z.string().trim().max(120).optional(),
  deliveryAddress: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  expectedDelivery: z.string().date().optional(),
  lineItems: z.array(lineSchema).min(1, "Add at least one line item").max(200),
});

/**
 * Writes an order without waiting for one to be raised. For an approved request it can be sent at once, within what was
 * approved. Without one, the order goes for approval like any other purchase and is sent when that's given.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });
    const org = await getMemberOrganization(user.id);
    if (!org) return NextResponse.json({ error: "This workspace wasn't found" }, { status: 404 });
    const profile = await prisma.user.findFirst({ where: { authId: user.id, organizationId: org.id }, select: { id: true, name: true, role: true, managerId: true, department: true, businessUnit: true, costCenter: true } });
    if (!profile) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
    { const blocked = moduleGuard(org, "INTAKE_TO_PO"); if (blocked) return blocked; }

    const parsed = createSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data;

    let requisition: ({ id: string; requisitionNumber: string } & Parameters<typeof codeFromRequest>[0]) | null = null;
    if (d.requisitionId) {
      const found = await prisma.requisition.findFirst({ where: { id: d.requisitionId, organizationId: org.id, status: "APPROVED" }, select: { id: true, requisitionNumber: true, ...CODED_REQUEST, requireSourcing: true, sourcingEventId: true, currency: true, totalAmount: true, purchaseOrders: { where: { status: { not: "CANCELLED" } }, select: { totalAmount: true } } } });
      if (!found) return NextResponse.json({ error: "That requisition isn't approved and waiting for a PO" }, { status: 422 });
      if (found.requireSourcing && !found.sourcingEventId) return NextResponse.json({ error: "This requisition is going out for competitive quotes — a PO can't be raised for it directly" }, { status: 422 });
      const ordered = found.purchaseOrders.reduce((n, o) => n + Number(o.totalAmount), 0), wanted = d.lineItems.reduce((n, l) => n + Math.round(l.quantity * l.unitPrice * 100) / 100, 0);
      if (found.currency !== d.currency) return NextResponse.json({ error: `${found.requisitionNumber} was approved in ${found.currency}, so the order has to be in ${found.currency} too` }, { status: 422 });
      if (Math.round((ordered + wanted) * 100) > Math.round(Number(found.totalAmount) * 100)) return NextResponse.json({ error: `That's more than was approved: ${found.requisitionNumber} is for ${money(Number(found.totalAmount), found.currency)}${ordered ? `, and ${money(ordered, found.currency)} of it is already ordered` : ""}. Lower the order, or leave the request off and ask for approval` }, { status: 422 });
      requisition = found;
    }

    let supplier: ({ id: string; name: string; status: string; onboardingStage: string | null } & Contactable) | null = null, site: SupplierSite | null = null;
    if (d.supplierId) {
      supplier = await prisma.supplier.findFirst({ where: { id: d.supplierId, organizationId: org.id }, select: { id: true, name: true, status: true, onboardingStage: true, contactName: true, contactEmail: true, paymentTerms: true, poTransmissionMethod: true, cxmlEndpoint: true } });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 422 });
      const ready = vendorReadiness(supplier);
      if (ready.ready === false) return NextResponse.json({ error: ready.reason }, { status: 422 });
      const picked = await pickSite({ organizationId: org.id, supplierId: supplier.id, siteId: d.siteId, deliverTo: d.deliveryAddress });
      if (picked.ok === false) return NextResponse.json({ error: picked.error }, { status: 422 });
      site = picked.site;
    }
    const usual = supplier && orderDetails(supplier, site);
    if (d.routingMethod === "CXML" && d.supplierEmail && !/^https?:\/\//i.test(d.supplierEmail)) return NextResponse.json({ error: "The cXML endpoint must be a full http(s) URL" }, { status: 422 });
    if (d.routingMethod === "EMAIL" && d.supplierEmail && !z.string().email().safeParse(d.supplierEmail).success) return NextResponse.json({ error: "That doesn't look like a valid email address" }, { status: 422 });

    const lines = d.lineItems.map(li => ({ ...li, lineTotal: Math.round(li.quantity * li.unitPrice * 100) / 100 }));
    const totalAmount = Math.round(lines.reduce((s, l) => s + l.lineTotal * 100, 0)) / 100;

    const save = (db: Prisma.TransactionClient, poNumber: string, requisitionId?: string, asked?: RequestInput) => db.purchaseOrder.create({
      data: {
        organizationId: org.id, poNumber, createdById: profile.id,
        requisitionId, supplierId: supplier?.id, siteId: site?.id, status: "DRAFT",
        chartOfAccountId: (asked ?? requisition)?.chartOfAccountId ?? undefined, glCoding: ((asked ?? requisition)?.glCoding as Prisma.InputJsonValue) ?? undefined,
        routingMethod: d.routingMethod, currency: d.currency,
        subtotal: totalAmount, taxAmount: 0, totalAmount,
        supplierEmail: d.routingMethod === "CXML" ? undefined : (d.supplierEmail || usual?.supplierEmail || undefined),
        cxmlEndpoint: d.routingMethod === "CXML" ? d.supplierEmail : undefined,
        paymentTerms: d.paymentTerms || usual?.paymentTerms || undefined,
        deliveryAddress: d.deliveryAddress || undefined, notes: d.notes || undefined,
        expectedDelivery: dueDate(d.expectedDelivery ? new Date(d.expectedDelivery) : null, lines) ?? undefined,
        lineItems: { create: inOrder(lines).map((l, i) => ({ createdAt: l.createdAt, description: l.description, partNumber: l.partNumber || partFrom(requisition?.lineItems, l.description, supplier?.id), itemType: l.itemType, pricingType: l.pricingType, unit: l.unit, startDate: l.startDate ? new Date(l.startDate) : undefined, endDate: l.endDate ? new Date(l.endDate) : undefined, scope: l.scope, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, glAccount: l.glAccount, supplierId: supplier?.id, ...(asked ? copyCode(asked.lineItems[i]) : codeFromRequest(requisition, l.description)) })) },
      },
      include: { supplier: { select: { id: true, name: true, contactEmail: true, contactName: true } }, requisition: { select: { requisitionNumber: true, title: true } }, lineItems: { orderBy: LINE_ORDER } },
    });
    let po: Awaited<ReturnType<typeof save>>, asked: { requisitionId?: string; approved?: boolean } = {};
    if (requisition) po = await withNumber("ORDER", org.id, n => save(prisma, n, requisition!.id));
    else {
      if (!d.about) return NextResponse.json({ error: "Say what this is for and choose a category, so it can be approved" }, { status: 422 });
      const about = d.about;
      // If the number was just taken nothing was saved, so the whole thing is simply tried again.
      const r = await withNumber("ORDER", org.id, poNumber => writeDirectOrder({ org, profile, about, origin: req.nextUrl.origin, order: { currency: d.currency, supplierId: supplier?.id ?? null, siteId: site?.id, deliveryAddress: d.deliveryAddress, expectedDelivery: d.expectedDelivery, lines: d.lineItems }, create: async (tx, requisitionId, data) => { po = await save(tx, poNumber, requisitionId, data); } }));
      if (r.status !== 201) return NextResponse.json(r.json, { status: r.status });
      asked = r.json;
    }
    await logAudit({ organizationId: org.id, userId: profile.id, userName: profile.name, action: "CREATED", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { manual: true, ...(asked.requisitionId && { askedForApproval: true }), ...(requisition && { fromRequisition: requisition.requisitionNumber }) } });
    return NextResponse.json({ purchaseOrder: po, ...asked }, { status: 201 });
  } catch (e) {
    return failed("purchase-orders POST", e, "Could not create the purchase order");
  }
}
