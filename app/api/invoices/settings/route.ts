import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { fileReader } from "@/lib/agents/llm";
import { logAudit } from "@/lib/audit";
import { invoiceAccess } from "@/lib/invoice-access";
import { problem } from "@/lib/errors";

export async function GET() {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  return NextResponse.json({ pricePct: a.org.matchPriceTolerancePct, qtyPct: a.org.matchQtyTolerancePct, autoApprove: a.org.invoiceAutoApprove, aiRead: a.org.invoiceAiRead, canEdit: a.profile.role === "ADMIN" });
}

const schema = z.object({ pricePct: z.number().min(0).max(25).optional(), qtyPct: z.number().min(0).max(25).optional(), autoApprove: z.boolean().optional(), aiRead: z.boolean().optional() });

/** The organisation's match rules. ADMIN only: loosening them changes what gets paid without a person looking. */
export async function PUT(req: NextRequest) {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  if (a.profile.role !== "ADMIN") return NextResponse.json({ error: "Only an Admin can change the match rules" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data;
  if (d.aiRead && !a.org.invoiceAiRead && !fileReader()) return NextResponse.json({ error: "Reading invoices with AI isn't set up yet" }, { status: 422 });
  await prisma.organization.update({ where: { id: a.org.id }, data: { ...(d.pricePct !== undefined && { matchPriceTolerancePct: d.pricePct }), ...(d.qtyPct !== undefined && { matchQtyTolerancePct: d.qtyPct }), ...(d.autoApprove !== undefined && { invoiceAutoApprove: d.autoApprove }), ...(d.aiRead !== undefined && { invoiceAiRead: d.aiRead }) } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "INVOICE", entityId: a.org.id, entityLabel: "Invoice rules", details: { from: { pricePct: a.org.matchPriceTolerancePct, qtyPct: a.org.matchQtyTolerancePct, autoApprove: a.org.invoiceAutoApprove, aiRead: a.org.invoiceAiRead }, to: d } });
  return NextResponse.json({ ok: true });
}
