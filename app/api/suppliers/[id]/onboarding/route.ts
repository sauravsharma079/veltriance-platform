import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { formSave, onboardingForm, saveFormSection } from "@/lib/onboarding-form";
import { supplierAccess } from "@/lib/supplier-access";

// Procurement filling in the onboarding form for a supplier who can't. It holds bank details, so it's for nobody else.

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "manage");
  if ("error" in a) return a.error;
  try { return NextResponse.json(await onboardingForm(a.supplier.id, a.org.name)); }
  catch (e) { return failed("suppliers/[id]/onboarding GET", e); }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await supplierAccess((await ctx.params).id, "manage");
  if ("error" in a) return a.error;
  if (a.supplier.status !== "PENDING_APPROVAL") return NextResponse.json({ error: "This supplier isn't in onboarding any more, so this form is closed" }, { status: 422 });
  const p = formSave.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: problem(p.error) }, { status: 422 });
  try {
    const r = await saveFormSection(a.supplier.id, p.data, { id: a.profile.id, name: a.profile.name });
    if (r.ok === false) return NextResponse.json({ error: r.error }, { status: r.status });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "SUPPLIER", entityId: a.supplier.id, entityLabel: a.supplier.name, details: { fields: [`${r.changed}, filled in for them`] } });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("suppliers/[id]/onboarding POST", e); }
}
