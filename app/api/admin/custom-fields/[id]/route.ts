import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { choicesProblem, questionEdit } from "@/lib/question-schema";

type P = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "That question no longer exists" }, { status: 404 });

/** The kind of answer can't change: answers already given wouldn't fit it. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const existing = await prisma.customField.findFirst({ where: { id: (await params).id, organizationId: a.org.id } });
    if (!existing) return gone();
    const parsed = questionEdit.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data, wrong = d.options && choicesProblem(existing.fieldType, d.options);
    if (wrong) return NextResponse.json({ error: wrong }, { status: 422 });
    const field = await prisma.customField.update({ where: { id: existing.id }, data: d });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "CUSTOM_FIELD", entityId: field.id, entityLabel: field.name, details: Object.fromEntries((["name", "required", "active"] as const).filter(k => field[k] !== existing[k]).map(k => [k, { from: existing[k], to: field[k] }])) });
    return NextResponse.json({ field });
  } catch (e) { return failed("admin/custom-fields/[id] PATCH", e); }
}

export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const existing = await prisma.customField.findFirst({ where: { id: (await params).id, organizationId: a.org.id } });
    if (!existing) return gone();
    await prisma.customField.delete({ where: { id: existing.id } });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "CUSTOM_FIELD", entityId: existing.id, entityLabel: existing.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/custom-fields/[id] DELETE", e); }
}
