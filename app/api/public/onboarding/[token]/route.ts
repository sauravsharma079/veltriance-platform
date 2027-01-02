import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { wake } from "@/lib/agents/events";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { tellChannel } from "@/lib/integrations/chat";
import { publicBaseUrl } from "@/lib/contracts";
import { supplierByPortalToken } from "@/lib/vendor-portal";
import { checklistFor } from "@/lib/onboarding";
import { formSaves, onboardingForm, saveFormSection } from "@/lib/onboarding-form";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";
import { problem } from "@/lib/errors";

// Leaves time for the agent this may start, which works after the answer has been sent.
export const maxDuration = 300;

/**
 * Unauthenticated endpoint behind a vendor's personal onboarding link. The token is 256 bits of
 * randomness (only its hash is stored). It exposes ONE supplier — their own record — and never
 * the buyer's internal notes, risk scores or anyone else's data. Editing is only possible while
 * the supplier is still awaiting approval.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const sup = await supplierByPortalToken((await ctx.params).token);
  if (!sup) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  const form = await onboardingForm(sup.id, sup.organization.name);
  return form ? NextResponse.json(form) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

const actionSchema = z.discriminatedUnion("action", [...formSaves, z.object({ action: z.literal("submit") })]);

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const sup = await supplierByPortalToken((await ctx.params).token);
  if (!sup) return NextResponse.json({ error: "This link isn't valid any more" }, { status: 404 });
  if (sup.status !== "PENDING_APPROVAL") return NextResponse.json({ error: sup.status === "ACTIVE" ? "You're already approved, so there's nothing more to fill in." : "This onboarding is closed." }, { status: 422 });
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const d = parsed.data;
  const audit = (details: Record<string, unknown>) => logAudit({ organizationId: sup.organizationId, userName: `${sup.name} (vendor)`, action: "UPDATED", entity: "SUPPLIER", entityId: sup.id, entityLabel: sup.name, details });

  if (d.action !== "submit") {
    const r = await saveFormSection(sup.id, d, null);
    if (r.ok === false) return NextResponse.json({ error: r.error }, { status: r.status });
    await audit({ portal: `${r.changed} saved` });
    return NextResponse.json({ ok: true });
  }

  // submit: "I'm done — please review". Only allowed when nothing is missing or invalid.
  const data = await checklistFor(sup.id);
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!data.checklist.readyForReview) return NextResponse.json({ error: `Not quite finished. ${data.checklist.missing.length} thing${data.checklist.missing.length === 1 ? " is" : "s are"} still needed.`, missing: data.checklist.missing.map(m => m.label) }, { status: 422 });
  await prisma.supplier.update({ where: { id: sup.id }, data: { portalSubmittedAt: new Date(), onboardingStage: "COMPLIANCE_REVIEW" } });
  await recomputeAndSaveSupplierRisk(sup.id);
  await audit({ portal: "submitted for review" });
  wake(sup.organizationId, "onboarding-agent");

  // Tell the people who can approve. Best effort — the in-app notification is the backstop.
  const team = await prisma.user.findMany({ where: { organizationId: sup.organizationId, role: { in: ["ADMIN", "PROCUREMENT"] }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { name: true, email: true } });
  tellChannel(sup.organizationId, { title: "A supplier is ready for review", text: `${sup.name} has filled in everything we asked for.`, path: `/suppliers/${sup.id}`, button: "Review the supplier" }, new URL(req.url).origin);
  const link = `${publicBaseUrl(new URL(req.url).origin)}/suppliers/${sup.id}`;
  await Promise.all(team.map(u => sendEmail({ to: u.email, subject: `Supplier ready for review: ${sup.name}`, text: `Hello ${u.name},\n\n${sup.name} has completed their supplier onboarding and is ready for your review.\n\nReview and approve here:\n${link}\n\n${sup.organization.name}` })));
  return NextResponse.json({ ok: true, notified: team.length });
}
