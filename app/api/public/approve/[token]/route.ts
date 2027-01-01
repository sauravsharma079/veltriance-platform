import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { howMuch, LINE_ORDER, termsOf } from "@/lib/lines";
import { prisma } from "@/lib/prisma";
import { branchesOf } from "@/lib/approval-branches";
import { NOT_DEACTIVATED } from "@/lib/user-status";
import { stepFor } from "@/lib/requisition-access";
import { STAGE } from "@/lib/requisition-journey";
import { verifyApprovalToken } from "@/lib/approval-notify";
import { activeDelegators } from "@/lib/approval-delegation";
import { decideStep } from "@/lib/requisition-approval";

/**
 * One-click approval from an email. Unauthenticated, but the token is signed, names a single approver
 * and approval stage, and expires. It only works while that exact stage is still open.
 */
async function load(token: string) {
  const link = verifyApprovalToken(token);
  if (!link) return null;
  const user = await prisma.user.findFirst({ where: { id: link.u, ...NOT_DEACTIVATED }, select: { id: true, name: true, role: true, organizationId: true } });
  const req = await prisma.requisition.findFirst({
    where: { id: link.r, organizationId: user?.organizationId ?? "-" },
    include: { requestor: { select: { name: true } }, organization: { select: { name: true } }, approvalSteps: { orderBy: { sequence: "asc" } }, lineItems: { orderBy: LINE_ORDER, select: { description: true, partNumber: true, itemType: true, pricingType: true, unit: true, startDate: true, endDate: true, scope: true, quantity: true, unitPrice: true, lineTotal: true, supplier: { select: { name: true } } }, take: 15 } },
  });
  if (!user || !req) return null;
  const pending = req.approvalSteps.filter(s => s.status === "PENDING");
  const seq = pending.length ? Math.min(...pending.map(s => s.sequence)) : null;
  const group = seq === null ? [] : pending.filter(s => s.sequence === seq);
  const delegators = await activeDelegators(user.id);
  const own = req.requestorId === user.id, step = own ? undefined : stepFor(group, user, req.requestorId, delegators), mine = !!step;
  const open = seq !== null && seq === link.g && mine;
  const reason = open ? null : seq === null ? `This request has already been ${req.status === "REJECTED" ? "rejected" : req.status === "CANCELLED" ? "cancelled" : "decided"}.` : seq !== link.g ? "This request has moved on to a later stage. Use the newer email, or open the app." : own ? "You made this request, so someone else has to decide it." : "You're no longer able to act on this step.";
  // Named only when several reviews are open at once, so it's clear which one this is.
  const review = step && branchesOf(group).length > 1 ? step.stepLabel || STAGE[step.stepType] : null;
  return { link, user, req, open, reason, step, review };
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const d = await load((await ctx.params).token);
  if (!d) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  const { req, user } = d;
  return NextResponse.json({
    organization: req.organization.name, approver: user.name, canDecide: d.open, closedReason: d.reason, stepId: d.open ? d.step?.id : null, review: d.open ? d.review : null,
    requisition: {
      number: req.requisitionNumber, title: req.title, requestor: req.requestor.name, amount: Number(req.totalAmount), currency: req.currency, status: req.status,
      category: req.category, department: req.department, justification: req.businessJustification, neededBy: req.requiredDate, deliveryLocation: req.deliveryLocation,
      policyException: req.policyException, policyExceptionNote: req.policyExceptionNote,
      lines: req.lineItems.map(l => ({ description: l.description, quantity: Number(l.quantity), amount: howMuch(l), terms: termsOf(l), unitPrice: Number(l.unitPrice), total: Number(l.lineTotal), supplier: l.supplier?.name ?? null })),
    },
  });
}

const schema = z.object({ decision: z.enum(["APPROVE", "REJECT"]), comment: z.string().trim().max(1000).optional(), stepId: z.string().max(100).optional() });

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const d = await load((await ctx.params).token);
  if (!d) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  if (!d.open) return NextResponse.json({ error: d.reason }, { status: 409 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  if (parsed.data.decision === "REJECT" && (parsed.data.comment ?? "").length < 3) return NextResponse.json({ error: "Please say why you're rejecting it" }, { status: 422 });
  const r = await decideStep({ organizationId: d.req.organizationId, requisitionId: d.req.id, actor: { id: d.user.id, name: d.user.name, role: d.user.role }, decision: parsed.data.decision, comment: parsed.data.comment, stepId: parsed.data.stepId, via: "email", origin: req.nextUrl.origin });
  return NextResponse.json(r.json, { status: r.status });
}
