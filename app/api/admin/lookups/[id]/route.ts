import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { namedIn, readReviewers, reviewersSchema, tidy, type Reviewers } from "@/lib/code-reviewers";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { carryRename, usedBy } from "@/lib/settings-checks";
import { listLabel } from "@/lib/settings-words";
import { outsideWorkspace } from "@/lib/workspace-refs";

type P = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "That's no longer on the list" }, { status: 404 });
const schema = z.object({
  label: z.string("Give it a name").trim().min(1, "Give it a name").max(160, "That name is too long"),
  code: z.string("Give it a code").trim().toUpperCase().min(1, "Give it a code").max(60, "That code is too long"),
  reviewers: reviewersSchema.nullable(),
}).partial();

/** Changes the name, the code or who reviews spending on it. Everything that refers to the old name or code moves with it. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, l = await prisma.lookup.findFirst({ where: { id: (await params).id, organizationId } });
    if (!l) return gone();
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { label = l.label, code = l.code } = parsed.data, reviewers = parsed.data.reviewers === undefined ? undefined : tidy(parsed.data.reviewers as Reviewers | null);
    const outside = await outsideWorkspace(organizationId, namedIn(reviewers));
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    if (label !== l.label && l.type !== "COMMODITY" && await prisma.lookup.findFirst({ where: { organizationId, type: l.type, id: { not: l.id }, label: { equals: label, mode: "insensitive" } }, select: { id: true } })) return NextResponse.json({ error: `"${label}" is already on this list` }, { status: 409 });
    if (code !== l.code && await prisma.lookup.findFirst({ where: { organizationId, type: l.type, id: { not: l.id }, code: { equals: code, mode: "insensitive" } }, select: { id: true } })) return NextResponse.json({ error: `The code ${code} is already on this list` }, { status: 409 });
    const lookup = await prisma.$transaction(async tx => {
      await carryRename(tx, organizationId, l, { code, label });
      if (l.type === "COMMODITY" && code !== l.code) await tx.lookup.updateMany({ where: { organizationId, type: l.type, parentCode: l.code }, data: { parentCode: code } });
      return tx.lookup.update({ where: { id: l.id }, data: { label, code, ...(reviewers !== undefined && { reviewers: reviewers ?? Prisma.DbNull }) } });
    }, { timeout: 20_000 });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "LOOKUP", entityId: l.id, entityLabel: `${label} (${listLabel(l.type)})`, details: { ...(label !== l.label && { name: { from: l.label, to: label } }), ...(code !== l.code && { code: { from: l.code, to: code } }), ...(reviewers !== undefined && JSON.stringify(reviewers) !== JSON.stringify(readReviewers(l.reviewers)) && { reviewersChanged: true }) } });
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
    const user = await usedBy(organizationId, l);
    if (user) return NextResponse.json({ error: `"${l.label}" can't be deleted while ${user} depends on it. Change that first` }, { status: 409 });
    const below = l.type === "COMMODITY" ? await prisma.lookup.count({ where: { organizationId, type: l.type, parentCode: l.code } }) : 0;
    if (below) return NextResponse.json({ error: `${below} ${below === 1 ? "code sits" : "codes sit"} under "${l.label}". Delete ${below === 1 ? "it" : "them"} first` }, { status: 409 });
    await prisma.lookup.delete({ where: { id: l.id } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "LOOKUP", entityId: l.id, entityLabel: `${l.label} (${listLabel(l.type)})` });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/lookups/[id] DELETE", e); }
}
