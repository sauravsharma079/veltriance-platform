import type { Organization, Prisma, User } from "@prisma/client";
import { z } from "zod";
import { codesOf } from "@/lib/account-codes";
import { copyCode } from "@/lib/account-codes-server";
import { isPast } from "@/lib/date-phrase";
import { problem } from "@/lib/errors";
import { prepareRequest, requestSchema, submitRequest, type RequestInput } from "@/lib/intake/submission";
import { DIRECT_ORDER, hasNoPrice } from "@/lib/order-approval";
import { prisma } from "@/lib/prisma";

// An order Procurement writes without a request is approved like any other purchase: a request is made for it, goes through
// the same rules, policies and budgets, and the order goes out when that's approved.

const text = (max: number) => z.string().trim().max(max).nullish().transform(v => v || undefined);
/** What approvers need to know that an order doesn't say. */
export const aboutSchema = z.object({
  category: z.string().trim().min(1, "Choose a category").max(200), reason: z.string().trim().min(3, "Say what this is for").max(4000),
  department: text(200), costCenter: text(200), answers: z.record(z.string().max(100), z.union([z.string().max(4000), z.number(), z.boolean()])).nullish(),
  chartOfAccountId: z.string().max(64).nullish(), glCoding: z.record(z.string().max(4), z.string().max(200)).nullish(),
});
type About = z.infer<typeof aboutSchema>;
type Profile = Pick<User, "id" | "name" | "role" | "managerId" | "department" | "businessUnit" | "costCenter">;
type Wanted = { currency: string; supplierId: string | null; siteId?: string | null; deliveryAddress?: string | null; expectedDelivery?: string | null; lines: { description: string; partNumber?: string | null; quantity: number; unitPrice: number; unit?: string | null; itemType?: "GOODS" | "SERVICES"; pricingType?: "QUANTITY" | "AMOUNT"; startDate?: string | null; endDate?: string | null; scope?: string | null; glAccount?: string | null; glCoaId?: string | null; glCoding?: Record<string, string> | null; taxRate?: number }[] };
type Made = { status: number; json: { error?: string; code?: string; requisitionId?: string; approved?: boolean } };

async function ask(o: { org: Organization; profile: Profile; order: Wanted; about: About; origin?: string; excludeOrderId?: string; /** Suppliers have already been asked to quote. */ quoted?: boolean; /** Gets the request as saved, for its account codes. */ link: (tx: Prisma.TransactionClient, requisitionId: string, data: RequestInput) => Promise<void> }): Promise<Made> {
  const { org, profile, order, about } = o, first = order.lines[0]?.description ?? "Order", more = order.lines.length - 1;
  const parsed = requestSchema.safeParse({
    title: `${first}${more > 0 ? ` and ${more} more` : ""}`.slice(0, 200), category: about.category, businessJustification: about.reason, department: about.department, costCenter: about.costCenter,
    currency: order.currency, deliveryLocation: order.deliveryAddress, requiredDate: order.expectedDelivery, customFieldAnswers: about.answers, chartOfAccountId: about.chartOfAccountId, glCoding: about.glCoding,
    lineItems: order.lines.map(l => ({ ...l, supplierId: order.supplierId, siteId: order.siteId })),
  });
  if (!parsed.success) return { status: 422, json: { error: problem(parsed.error) } };
  const ready = await prepareRequest(org, profile, parsed.data, { excludeOrderId: o.excludeOrderId });
  if (ready.ok === false) return { status: ready.status, json: { error: ready.error, code: ready.code } };
  const { decision } = ready.request.plan;
  if (decision.requireSourcing && !o.quoted) return { status: 422, json: { error: "Your policies ask suppliers to quote on a purchase like this. Make it a request instead, and suppliers are asked to quote before it goes for approval", code: "QUOTES" } };
  decision.requireSourcing = false;
  const done = await submitRequest(org, profile, ready.request, o.origin, { keep: { [DIRECT_ORDER]: true }, link: o.link });
  if (done.ok === false) return { status: done.status, json: { error: done.error } };
  return { status: 201, json: { requisitionId: done.requisition.id, approved: decision.steps.length === 0 } };
}

/** A new order, written and put up for approval in one step. */
export async function writeDirectOrder(o: { org: Organization; profile: Profile; order: Wanted; about: About; origin?: string; create: (tx: Prisma.TransactionClient, requisitionId: string, data: RequestInput) => Promise<void> }): Promise<Made> {
  if (!o.order.supplierId) return { status: 422, json: { error: "Choose a supplier" } };
  if (o.order.lines.some(l => Math.round(l.quantity * l.unitPrice * 100) <= 0)) return { status: 422, json: { error: "Every item needs a price, so approvers know what they're agreeing to" } };
  return ask({ ...o, link: o.create });
}

const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const taxRate = (o: { subtotal: unknown; taxAmount: unknown }) => (Number(o.subtotal) > 0 ? Math.min(1, Number(o.taxAmount) / Number(o.subtotal)) : 0);

/** An unsent order that has no request behind it, such as one made from an award that didn't start as a request. */
export async function askForOrder(o: { org: Organization; profile: Profile; poId: string; about: About; origin?: string }): Promise<Made> {
  const po = await prisma.purchaseOrder.findFirst({ where: { id: o.poId, organizationId: o.org.id }, include: { lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } });
  if (!po) return { status: 404, json: { error: "Not found" } };
  if (po.status !== "DRAFT") return { status: 409, json: { error: "This order isn't waiting to be sent any more" } };
  if (po.requisitionId) return { status: 409, json: { error: "Someone has already asked for approval" } };
  if (!po.supplierId) return { status: 422, json: { error: "Choose a supplier first, so approvers know who it's from" } };
  if (hasNoPrice(po)) return { status: 422, json: { error: "Add the price first, so approvers know what they're agreeing to" } };
  const quoted = await prisma.sourcingEvent.count({ where: { organizationId: o.org.id, awardedPoId: po.id } });
  return ask({
    ...o, excludeOrderId: po.id, quoted: quoted > 0,
    order: { currency: po.currency, supplierId: po.supplierId, siteId: po.siteId, deliveryAddress: po.deliveryAddress, expectedDelivery: po.expectedDelivery && po.expectedDelivery > new Date() ? po.expectedDelivery.toISOString().slice(0, 10) : null,
      lines: po.lineItems.map(l => ({ description: l.description, partNumber: l.partNumber, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), unit: l.unit, itemType: l.itemType, pricingType: l.pricingType, scope: l.scope, startDate: isoDay(l.startDate), endDate: l.endDate && !isPast(l.endDate) ? isoDay(l.endDate) : null, glAccount: l.glAccount, ...(codesOf(l) && { glCoaId: l.glCoaId, glCoding: codesOf(l) }), taxRate: taxRate(po) })) },
    link: async (tx, requisitionId, data) => {
      const r = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: "DRAFT", requisitionId: null }, data: { requisitionId, chartOfAccountId: data.chartOfAccountId, glCoding: data.glCoding } });
      if (r.count === 0) throw new Error("ORDER_TAKEN");
      for (const [i, l] of po.lineItems.entries()) await tx.purchaseOrderLineItem.update({ where: { id: l.id }, data: copyCode(data.lineItems[i]) });
    },
  });
}
