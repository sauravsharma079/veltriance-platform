import { CustomFieldEntity } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { choicesProblem, questionCreate } from "@/lib/question-schema";
import { ROLE_KEYS } from "@/lib/settings-words";

/** ?entity= narrows it, ?active=true leaves out switched-off questions, and ?category= gives that category's plus those asked for all. */
export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ROLE_KEYS });
    if ("error" in a) return a.error;
    const q = req.nextUrl.searchParams, entity = q.get("entity"), category = q.get("category");
    const fields = await prisma.customField.findMany({
      where: { organizationId: a.org.id, ...(entity && entity in CustomFieldEntity && { entity: entity as CustomFieldEntity }), ...(q.get("active") === "true" && { active: true }), ...(category && { OR: [{ categories: { isEmpty: true } }, { categories: { has: category } }] }) },
      orderBy: [{ entity: "asc" }, { sortOrder: "asc" }],
    });
    return NextResponse.json({ fields });
  } catch (e) { return failed("admin/custom-fields GET", e); }
}

export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = questionCreate.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data, wrong = choicesProblem(d.fieldType, d.options);
    if (wrong) return NextResponse.json({ error: wrong }, { status: 422 });
    const organizationId = a.org.id, others = await prisma.customField.findMany({ where: { organizationId, entity: d.entity }, select: { name: true, fieldKey: true, sortOrder: true } });
    if (others.some(o => o.name.toLowerCase() === d.name.toLowerCase())) return NextResponse.json({ error: "You already ask that. Change the existing question instead" }, { status: 409 });
    // Answers are filed under this key for good. A question written in another script leaves nothing to make one from.
    const base = d.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "question", keys = new Set(others.map(o => o.fieldKey));
    let fieldKey = base;
    for (let n = 2; keys.has(fieldKey); n++) fieldKey = `${base}_${n}`;
    const field = await prisma.customField.create({ data: { ...d, name: d.name, organizationId, fieldKey, options: d.fieldType === "DROPDOWN" ? d.options : [], categories: d.entity === "REQUISITION" ? d.categories ?? [] : [], sortOrder: Math.max(0, ...others.map(o => o.sortOrder)) + 1 } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "CUSTOM_FIELD", entityId: field.id, entityLabel: field.name });
    return NextResponse.json({ field }, { status: 201 });
  } catch (e) { return failed("admin/custom-fields POST", e); }
}
