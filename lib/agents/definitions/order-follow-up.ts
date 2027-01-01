import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { publicBaseUrl } from "@/lib/contracts";
import { day } from "@/lib/format";
import { kindOf } from "@/lib/lines";
import { greeting } from "@/lib/supplier-sites";
import { writeToSupplier } from "@/lib/agents/contact";
import { defineTool, type AgentDef, type Planned } from "@/lib/agents/runtime";

const DAY = 86_400_000;
export const CONFIRM_AFTER_DAYS = 3, LATE_AFTER_DAYS = 2, EVERY_DAYS = 5, MAX_CHASES = 2, FORGET_AFTER_DAYS = 60;
export type Chase = "confirm" | "late";
type Order = { status: string; routingMethod: string; issuedAt: Date | null; expectedDelivery: Date | null };

/** Pure. What, if anything, an order should be chased for. Orders placed outside the platform are left to whoever placed them. */
export function chaseFor(o: Order, now = new Date()): Chase | null {
  if (o.routingMethod === "MANUAL") return null;
  const since = (d: Date | null) => (d ? (now.getTime() - d.getTime()) / DAY : -1);
  if (["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(o.status) && since(o.expectedDelivery) >= LATE_AFTER_DAYS) return since(o.expectedDelivery) <= FORGET_AFTER_DAYS ? "late" : null;
  if (o.status === "SENT" && o.routingMethod === "EMAIL" && since(o.issuedAt) >= CONFIRM_AFTER_DAYS && since(o.issuedAt) <= FORGET_AFTER_DAYS) return "confirm";
  return null;
}

/** Pure. Enough time since the last one, and not too many already. Something waiting for approval, or refused, counts too. */
export function mayChase(earlier: { kind: string; at: Date }[], kind: Chase, now = new Date()): boolean {
  if (earlier.filter(e => e.kind === kind).length >= MAX_CHASES) return false;
  return !earlier.some(e => now.getTime() - e.at.getTime() < EVERY_DAYS * DAY);
}

const chaseOrder = defineTool({
  name: "chase_order",
  description: "Emails a supplier about an order they haven't confirmed, or that's overdue.",
  risk: "write",
  input: z.object({ orderId: z.string().min(1), kind: z.enum(["confirm", "late"]), supplierName: z.string(), subject: z.string().min(3), body: z.string().min(20) }),
  async run(ctx, input) {
    const o = await prisma.purchaseOrder.findFirst({ where: { id: input.orderId, organizationId: ctx.organizationId }, include: { supplier: { select: { id: true, name: true, status: true, contactEmail: true } }, site: { select: { contactEmail: true } } } });
    if (!o?.supplier) throw new Error("That order no longer exists");
    if (chaseFor(o) !== input.kind) throw new Error(`${o.poNumber} has moved on, so there's nothing to chase`);
    if (o.supplier.status !== "ACTIVE") throw new Error(`${o.supplier.name} isn't an active supplier, so they weren't contacted`);
    const to = o.supplierEmail ?? o.site?.contactEmail ?? o.supplier.contactEmail;
    if (!to) throw new Error(`${o.supplier.name} has no email address on file`);
    await writeToSupplier({ organizationId: ctx.organizationId, supplierId: o.supplier.id, to, subject: input.subject, body: input.body, from: "Order Follow-up" });
    return { sentTo: to };
  },
  async stillNeeded(ctx, input) {
    const o = await prisma.purchaseOrder.findFirst({ where: { id: input.orderId, organizationId: ctx.organizationId } });
    return !!o && chaseFor(o) === input.kind;
  },
});

export const orderFollowUp: AgentDef = {
  key: "order-follow-up",
  title: "Order Follow-up",
  description: `Asks suppliers to confirm orders they haven't answered within ${CONFIRM_AFTER_DAYS} days, and for a new date when a delivery is late. At most ${MAX_CHASES} emails about each, then it leaves the order to you.`,
  module: "INTAKE_TO_PO", stage: "order", starts: "Every day",
  schedule: "daily", maxSteps: 1, instructions: "", kickoff: () => "",
  async plan(ctx) {
    const now = new Date();
    const [orders, earlier] = await Promise.all([
      prisma.purchaseOrder.findMany({ where: { organizationId: ctx.organizationId, status: { in: ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] }, routingMethod: { not: "MANUAL" }, supplier: { status: "ACTIVE" } }, include: { supplier: { select: { name: true, contactName: true, contactEmail: true } }, site: { select: { contactName: true, contactEmail: true } }, organization: { select: { name: true } }, lineItems: { select: { itemType: true, quantity: true, receivedQty: true } } }, orderBy: { createdAt: "asc" }, take: 500 }),
      prisma.agentAction.findMany({ where: { organizationId: ctx.organizationId, agentKey: "order-follow-up", status: { not: "FAILED" }, createdAt: { gte: new Date(now.getTime() - 2 * FORGET_AFTER_DAYS * DAY) } }, select: { input: true, createdAt: true } }),
    ]);
    const actions: Planned[] = [];
    for (const o of orders) {
      const kind = chaseFor(o, now), mine = earlier.map(e => ({ ...(e.input as { orderId: string; kind: string }), at: e.createdAt })).filter(e => e.orderId === o.id);
      if (!kind || !(o.supplierEmail ?? o.site?.contactEmail ?? o.supplier!.contactEmail) || !mayChase(mine, kind, now)) continue;
      const hello = `Dear ${greeting(o.supplier, o.site, o.supplier!.name)},`, portal = `${publicBaseUrl()}/supplier`;
      const work = kindOf(o.lineItems.filter(l => Number(l.receivedQty) < Number(l.quantity))) === "services", some = o.status === "PARTIALLY_RECEIVED";
      actions.push({
        tool: "chase_order",
        why: kind === "confirm" ? `${o.supplier!.name} hasn't confirmed ${o.poNumber}, sent on ${day(o.issuedAt!)}` : `${o.poNumber} from ${o.supplier!.name} was due on ${day(o.expectedDelivery!)}${work ? (some ? " and only part of it is done" : " and the work hasn't been recorded as done") : some ? " and only part of it has arrived" : " and hasn't been recorded as delivered"}`,
        input: {
          orderId: o.id, kind, supplierName: o.supplier!.name,
          subject: kind === "confirm" ? `Please confirm purchase order ${o.poNumber}` : work ? `When will the work on purchase order ${o.poNumber} be finished?` : `When will purchase order ${o.poNumber} arrive?`,
          body: kind === "confirm"
            ? `${hello}\n\nWe sent you purchase order ${o.poNumber} on ${day(o.issuedAt!)} and haven't had your confirmation yet.\n\nPlease confirm it in the supplier portal. Sign in with your email address, no password needed:\n${portal}\n\nIf something in the order isn't right, reply to this email.`
            : work ? `${hello}\n\nThe work on purchase order ${o.poNumber} was due to be finished on ${day(o.expectedDelivery!)}, and our records show ${some ? "that only part of it is done" : "it isn't done yet"}.\n\nPlease reply with the date we can expect ${some ? "the rest" : "it"} to be finished. If it's already done, please tell us when and who accepted it.`
            : `${hello}\n\nPurchase order ${o.poNumber} was due on ${day(o.expectedDelivery!)}, and our records show ${o.status === "PARTIALLY_RECEIVED" ? "that only part of it has arrived" : "it hasn't arrived"}.\n\nPlease reply with the date we can expect ${o.status === "PARTIALLY_RECEIVED" ? "the rest" : "it"}. If you have already delivered it, please tell us when and who received it.`,
        },
      });
    }
    return { actions, summary: actions.length ? `${actions.length} order${actions.length === 1 ? "" : "s"} to follow up: ${actions.map(a => a.why).join("; ")}.` : "Checked open orders. None needs chasing." };
  },
  tools: [chaseOrder],
};
