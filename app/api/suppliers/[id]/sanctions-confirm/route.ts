import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { orgAccess } from "@/lib/org-access";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

const schema = z.object({ confirmed: z.boolean(), reason: z.string().trim().min(3).max(500) });

/**
 * The one deliberate, audited override the whole risk framework defers to: a person records that
 * a sanctions or debarment match is confirmed. Setting it forces the supplier to Critical/Blocked
 * regardless of every other score. Clearing it only lowers the score again — it never reactivates
 * the supplier on its own, since coming back from Blocked is always a full re-screen (see the
 * supplier status model), not a flag flip.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "SUPPLIER_RISK" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "A reason of at least a few words is required — it goes in the audit trail" }, { status: 422 });

  const existing = await prisma.supplier.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true, name: true, sanctionsConfirmed: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.sanctionsConfirmed === parsed.data.confirmed) return NextResponse.json({ error: `Already ${parsed.data.confirmed ? "confirmed" : "cleared"}` }, { status: 409 });

  await prisma.supplier.update({ where: { id }, data: { sanctionsConfirmed: parsed.data.confirmed } });
  await logAudit({
    organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name,
    action: "UPDATED", entity: "SUPPLIER", entityId: id, entityLabel: existing.name,
    details: { sanctionsConfirmed: parsed.data.confirmed, reason: parsed.data.reason },
  });
  const breakdown = await recomputeAndSaveSupplierRisk(id);
  return NextResponse.json({
    breakdown,
    note: parsed.data.confirmed ? "Supplier forced to Critical and Blocked." : "Cleared — risk recomputed, but the supplier's status was left as-is; reactivating it is a separate, deliberate decision.",
  });
}
