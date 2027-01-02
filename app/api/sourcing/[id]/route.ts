import { NextRequest, NextResponse, after } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { settingUp } from "@/lib/before-approval";
import { partQuoted } from "@/lib/part-quotes";
import { sourcingAccess } from "@/lib/sourcing-access";
import { EVENT_TYPES, closeOverdueEvents, scoreBids } from "@/lib/sourcing";
import { tellBidders } from "@/lib/sourcing-invites";
import { canReopen } from "@/lib/sourcing-rules";
import { itemSchema } from "@/lib/sourcing-schema";
import { problem } from "@/lib/errors";

// Leaves time for the agent this may start, which works after the answer has been sent.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  const a = await sourcingAccess();
  if ("error" in a) return a.error;
  await closeOverdueEvents(a.org.id); // a passed deadline closes bidding now, not at tomorrow's cron
  const { id } = await ctx.params;
  const event = await prisma.sourcingEvent.findFirst({
    where: { id, organizationId: a.org.id },
    include: {
      owner: { select: { id: true, name: true } },
      items: { orderBy: { sequence: "asc" } },
      invites: {
        // tokenHash is never selected: it's the credential behind a supplier's bid link.
        select: {
          id: true, name: true, contactName: true, email: true, status: true, invitedAt: true, viewedAt: true, declineReason: true, supplierId: true,
          supplier: { select: { id: true, name: true, riskLevel: true, riskScore: true, rating: true, status: true, onboardingStage: true } },
          bid: { include: { lines: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const submitted = event.invites.filter(i => i.bid);
  const scores = scoreBids(submitted.map(i => ({ inviteId: i.id, total: Number(i.bid!.totalAmount), leadTimeDays: i.bid!.leadTimeDays, riskLevel: i.supplier?.riskLevel ?? null })));
  const request = event.requisitionId ? await prisma.requisition.findFirst({ where: { id: event.requisitionId, organizationId: a.org.id }, select: { id: true, requisitionNumber: true } }) : null;
  return NextResponse.json({ event: { ...event, request }, scores });
}

const patchSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  type: z.enum(EVENT_TYPES).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  deadline: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  requiredDate: z.string().date().nullable().optional(),
  deliveryLocation: z.string().trim().max(300).nullable().optional(),
  terms: z.string().trim().max(10_000).nullable().optional(),
  questions: z.array(z.object({ id: z.string().min(1).max(40), text: z.string().trim().min(3).max(500), required: z.boolean() })).max(30).optional(),
  items: z.array(itemSchema).max(200).optional(),
});

/**
 * DRAFT: everything is editable. OPEN: only the deadline, and only to extend it:
 * changing what suppliers priced against, mid-bid, would be unfair to those who already did.
 * A request that closed without a single quote can be opened again the same way.
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await sourcingAccess();
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const existing = await prisma.sourcingEvent.findFirst({ where: { id, organizationId: a.org.id }, include: { _count: { select: { invites: { where: { bid: { isNot: null } } } } } } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data;

  const reopening = canReopen(existing, existing._count.invites);
  if (existing.status === "OPEN" || reopening) {
    const others = Object.keys(d).filter(k => k !== "deadline");
    if (others.length > 0) return NextResponse.json({ error: "Once suppliers have it, only the due date can change, and only to a later one" }, { status: 422 });
    if (!d.deadline) return NextResponse.json({ error: "Nothing to change" }, { status: 422 });
    const next = new Date(d.deadline);
    if (next.getTime() < Date.now() + 5 * 60_000) return NextResponse.json({ error: "Set a due date that is at least a few minutes from now" }, { status: 422 });
    if (existing.deadline && next <= existing.deadline && !reopening) return NextResponse.json({ error: "The new due date has to be later than the current one" }, { status: 422 });
  } else if (existing.status !== "DRAFT") {
    return NextResponse.json({ error: `A ${existing.status.toLowerCase()} request can't be changed` }, { status: 422 });
  }

  if (d.currency && d.currency !== existing.currency && existing.requisitionId) {
    // The rest of the request is priced already, and the two are added up before anyone approves it.
    const r = await prisma.requisition.findFirst({ where: { id: existing.requisitionId, organizationId: a.org.id }, select: { currency: true, status: true, customFieldAnswers: true } });
    if (r && settingUp(r) && partQuoted(r.customFieldAnswers) !== null && d.currency !== r.currency) return NextResponse.json({ error: `The rest of the request is in ${r.currency}, so ask for quotes in ${r.currency} too` }, { status: 422 });
  }

  const event = await prisma.$transaction(async tx => {
    if (d.items) {
      // Drafts have no bids, so replacing the item list can't orphan anything.
      await tx.sourcingItem.deleteMany({ where: { eventId: id } });
      await tx.sourcingItem.createMany({ data: d.items.map((it, i) => ({ eventId: id, sequence: i + 1, description: it.description, quantity: it.quantity, unit: it.unit ?? null, specification: it.specification ?? null, targetPrice: it.targetPrice ?? null })) });
    }
    return tx.sourcingEvent.update({
      where: { id },
      data: {
        ...(reopening && { status: "OPEN" as const, evaluation: Prisma.DbNull }),
        ...(d.title !== undefined && { title: d.title }), ...(d.type !== undefined && { type: d.type }),
        ...(d.description !== undefined && { description: d.description }), ...(d.category !== undefined && { category: d.category }),
        ...(d.currency !== undefined && { currency: d.currency }), ...(d.deliveryLocation !== undefined && { deliveryLocation: d.deliveryLocation }),
        ...(d.terms !== undefined && { terms: d.terms }), ...(d.questions !== undefined && { questions: d.questions }),
        ...(d.deadline !== undefined && { deadline: d.deadline ? new Date(d.deadline) : null }),
        ...(d.requiredDate !== undefined && { requiredDate: d.requiredDate ? new Date(d.requiredDate) : null }),
      },
    });
  });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SOURCING", entityId: id, entityLabel: `${existing.eventNumber} ${existing.title}`, details: { fields: Object.keys(d) } });
  if (existing.status !== "DRAFT") after(() => tellBidders({ eventId: id, news: "extended", orgName: a.org.name }));
  return NextResponse.json({ event });
}
