import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { usedBy } from "@/lib/settings-checks";
import { listLabel } from "@/lib/settings-words";

type P = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "That's no longer on the list" }, { status: 404 });
const PERSON: Record<string, "department" | "costCenter"> = { DEPARTMENT: "department", COST_CENTER: "costCenter" };

/** Renames a value. People in a renamed department or cost centre move with it. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, l = await prisma.lookup.findFirst({ where: { id: (await params).id, organizationId } });
    if (!l) return gone();
    const parsed = z.object({ label: z.string("Give it a name").trim().min(1, "Give it a name").max(160, "That name is too long") }).safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { label } = parsed.data;
    if (label === l.label) return NextResponse.json({ lookup: l });
    if (l.type !== "COMMODITY" && await prisma.lookup.findFirst({ where: { organizationId, type: l.type, id: { not: l.id }, label: { equals: label, mode: "insensitive" } }, select: { id: true } })) return NextResponse.json({ error: `"${label}" is already on this list` }, { status: 409 });
    const user = await usedBy(organizationId, l.type, l.label);
    if (user) return NextResponse.json({ error: `"${l.label}" can't be renamed while ${user} depends on it. Add "${label}" as a new entry, change that, then remove the old one` }, { status: 409 });
    const field = PERSON[l.type];
    const [lookup] = await prisma.$transaction([
      prisma.lookup.update({ where: { id: l.id }, data: { label } }),
      ...(field ? [prisma.user.updateMany({ where: { organizationId, [field]: l.label }, data: { [field]: label } })] : []),
    ]);
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "LOOKUP", entityId: l.id, entityLabel: `${label} (${listLabel(l.type)})`, details: { name: { from: l.label, to: label } } });
    return NextResponse.json({ lookup });
  } catch (e) { return failed("admin/lookups/[id] PATCH", e); }
}

/** Takes a value off the list. Past requests keep the words they were made with. */
export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, l = await prisma.lookup.findFirst({ where: { id: (await params).id, organizationId } });
    if (!l) return gone();
    const user = await usedBy(organizationId, l.type, l.label);
    if (user) return NextResponse.json({ error: `"${l.label}" can't be removed while ${user} depends on it. Change that first` }, { status: 409 });
    const below = l.type === "COMMODITY" ? await prisma.lookup.count({ where: { organizationId, type: l.type, parentCode: l.code } }) : 0;
    if (below) return NextResponse.json({ error: `${below} ${below === 1 ? "code sits" : "codes sit"} under "${l.label}". Remove ${below === 1 ? "it" : "them"} first` }, { status: 409 });
    await prisma.lookup.delete({ where: { id: l.id } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "LOOKUP", entityId: l.id, entityLabel: `${l.label} (${listLabel(l.type)})` });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/lookups/[id] DELETE", e); }
}
