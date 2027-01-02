import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { activeDelegators } from "@/lib/approval-delegation";
import { purchaseOrderScope } from "@/lib/permissions";
import { statusOf } from "@/lib/before-approval";
import { hasModule } from "@/lib/licensing";
import { stateOf } from "@/lib/receipts";
import { getCurrentOrganization } from "@/lib/tenant";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return NextResponse.json({ results: [] });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

  const [profile, organization] = await Promise.all([
    prisma.user.findUnique({ where: { authId: user.id } }),
    getCurrentOrganization(),
  ]);
  if (!profile || !organization || profile.organizationId !== organization.id)
    return NextResponse.json({ error: "You're not signed in. Sign in and try again" }, { status: 401 });

  const orgId = organization.id;

  // Same visibility as opening the record itself, so search never names something the person can't see.
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const me = [profile.id, ...(buyer ? [] : await activeDelegators(profile.id))];
  const mayOpen: Prisma.RequisitionWhereInput = buyer ? {} : { OR: [
    { requestorId: profile.id }, { watchers: { some: { userId: profile.id } } }, { approvalSteps: { some: { approverId: { in: me } } } },
    ...(profile.role === "APPROVER" ? [{ approvalSteps: { some: { approverId: null, stepType: "MANAGER" as const } } }] : []),
  ] };
  const orderScope = (await purchaseOrderScope(user.id, orgId)) ?? { id: "" };

  const [requisitions, suppliers, purchaseOrders, receipts, invoices, quotes, contracts] = await Promise.all([
    prisma.requisition.findMany({
      where: {
        organizationId: orgId,
        AND: [mayOpen],
        OR: [
          { title: { contains: q, mode: "insensitive" } },
          { requisitionNumber: { contains: q, mode: "insensitive" } },
          { category: { contains: q, mode: "insensitive" } },
          { description: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, requisitionNumber: true, title: true, status: true, customFieldAnswers: true, totalAmount: true, currency: true },
      take: 5,
    }),
    prisma.supplier.findMany({
      where: {
        organizationId: orgId,
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { category: { contains: q, mode: "insensitive" } },
          { code: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, name: true, category: true, status: true, preferred: true },
      take: 5,
    }),
    prisma.purchaseOrder.findMany({
      where: {
        organizationId: orgId,
        AND: [orderScope],
        OR: [
          { poNumber: { contains: q, mode: "insensitive" } },
          { supplier: { name: { contains: q, mode: "insensitive" } } },
        ],
      },
      select: { id: true, poNumber: true, status: true, totalAmount: true, currency: true, supplier: { select: { name: true } } },
      take: 3,
    }),
    prisma.goodsReceipt.findMany({
      where: { organizationId: orgId, purchaseOrder: { AND: [orderScope] }, OR: [{ receiptNumber: { contains: q, mode: "insensitive" } }, { deliveryNote: { contains: q, mode: "insensitive" } }, { purchaseOrder: { poNumber: { contains: q, mode: "insensitive" } } }] },
      select: { id: true, receiptNumber: true, complete: true, voidedAt: true, purchaseOrder: { select: { poNumber: true, supplier: { select: { name: true } } } } }, orderBy: { receivedAt: "desc" }, take: 3,
    }),
    buyer && hasModule(organization, "INVOICING") ? prisma.invoice.findMany({
      where: { organizationId: orgId, OR: [{ invoiceNumber: { contains: q, mode: "insensitive" } }, { internalNumber: { contains: q, mode: "insensitive" } }, { supplier: { name: { contains: q, mode: "insensitive" } } }] },
      select: { id: true, invoiceNumber: true, status: true, supplier: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 3,
    }) : [],
    buyer && hasModule(organization, "SOURCING") ? prisma.sourcingEvent.findMany({
      where: { organizationId: orgId, OR: [{ title: { contains: q, mode: "insensitive" } }, { eventNumber: { contains: q, mode: "insensitive" } }, { category: { contains: q, mode: "insensitive" } }] },
      select: { id: true, eventNumber: true, title: true, status: true }, orderBy: { updatedAt: "desc" }, take: 3,
    }) : [],
    // An Approver finds only the contracts they may open: the same rule as approverMayView.
    (buyer || profile.role === "APPROVER") && hasModule(organization, "CONTRACTS") ? prisma.contract.findMany({
      where: { organizationId: orgId, AND: [buyer ? {} : { OR: [{ approverId: profile.id }, { approvedById: profile.id }, { status: "PENDING_APPROVAL", approverId: null }] }], OR: [{ title: { contains: q, mode: "insensitive" } }, { contractNumber: { contains: q, mode: "insensitive" } }, { supplier: { name: { contains: q, mode: "insensitive" } } }] },
      select: { id: true, contractNumber: true, title: true, status: true }, orderBy: { updatedAt: "desc" }, take: 3,
    }) : [],
  ]);

  return NextResponse.json({
    results: [
      ...requisitions.map(r => ({ type: "requisition", id: r.id, title: r.title, sub: r.requisitionNumber, status: statusOf(r), href: `/requisitions/${r.id}` })),
      ...suppliers.map(s => ({ type: "supplier", id: s.id, title: s.name, sub: s.category ?? "Supplier", status: s.status, href: `/suppliers/${s.id}` })),
      ...purchaseOrders.map(p => ({ type: "po", id: p.id, title: p.poNumber, sub: p.supplier?.name ?? "Purchase Order", status: p.status, href: `/purchase-orders/${p.id}` })),
      ...receipts.map(r => ({ type: "receipt", id: r.id, title: r.receiptNumber, sub: [r.purchaseOrder.poNumber, r.purchaseOrder.supplier?.name].filter(Boolean).join(", "), status: stateOf(r), href: `/inventory/${r.id}` })),
      ...invoices.map(i => ({ type: "invoice", id: i.id, title: i.invoiceNumber, sub: i.supplier.name, status: i.status, href: `/invoices/${i.id}` })),
      ...quotes.map(e => ({ type: "sourcing", id: e.id, title: e.title, sub: e.eventNumber, status: e.status, href: `/sourcing/${e.id}` })),
      ...contracts.map(c => ({ type: "contract", id: c.id, title: c.title, sub: c.contractNumber, status: c.status, href: `/contracts/${c.id}` })),
    ],
  });
}
