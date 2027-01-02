import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { NOT_DEACTIVATED } from "@/lib/user-status";
import { verifyLink } from "@/lib/signed-links";
import { hasModule } from "@/lib/licensing";
import { newSupplierOn } from "@/lib/intake/answers";
import { submitDraft } from "@/lib/requisition-submit";

async function load(token: string) {
  const c = verifyLink<{ r: string; u: string }>(token, "intake-confirm");
  if (!c) return null;
  const req = await prisma.requisition.findFirst({ where: { id: c.r, requestorId: c.u, requestor: NOT_DEACTIVATED }, include: { lineItems: { orderBy: { createdAt: "asc" } }, organization: true, requestor: true } });
  return req && hasModule(req.organization, "INTAKE_TO_PO") ? req : null;
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const r = await load((await ctx.params).token);
  if (!r) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  return NextResponse.json({ organization: r.organization.name, number: r.requisitionNumber, title: r.title, category: r.category, currency: r.currency, total: Number(r.totalAmount), status: r.status, newSupplier: newSupplierOn(r.customFieldAnswers)?.name ?? null, lines: r.lineItems.map(l => ({ description: l.description, unit: l.unit, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice) })) });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const r = await load((await ctx.params).token);
  if (!r) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  if (r.status !== "DRAFT") return NextResponse.json({ error: "This request has already been submitted" }, { status: 409 });
  const out = await submitDraft({ requisition: r, organizationId: r.organizationId, origin: req.nextUrl.origin, actor: { id: r.requestor.id, name: r.requestor.name, role: r.requestor.role, managerId: r.requestor.managerId } });
  const j = out.json as { policy?: { first?: boolean; autoApproved: boolean; requireSourcing: boolean }; error?: string };
  return NextResponse.json(out.status === 200 ? { ok: true, first: !!j.policy?.first, autoApproved: !!j.policy?.autoApproved, requireSourcing: !!j.policy?.requireSourcing } : j, { status: out.status });
}
