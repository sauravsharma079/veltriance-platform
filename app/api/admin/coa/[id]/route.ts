import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

type P = { params: Promise<{ id: string }> };
const schema = z.object({ isActive: z.boolean() }).or(z.object({ segmentId: z.string(), isRequired: z.boolean() })).or(z.object({ removeValueId: z.string() }));

/** Offers the chart or stops offering it, says whether a part has to be filled in, or retires a code. Requests already coded keep their codes. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const coa = await prisma.chartOfAccount.findFirst({ where: { id: (await params).id, organizationId: a.org.id }, select: { id: true, name: true } });
    if (!coa) return NextResponse.json({ error: "That chart of accounts no longer exists" }, { status: 404 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data;
    let details: Record<string, unknown>;
    if ("isActive" in d) { await prisma.chartOfAccount.update({ where: { id: coa.id }, data: d }); details = { active: { from: !d.isActive, to: d.isActive } }; }
    else if ("segmentId" in d) {
      if ((await prisma.coaSegment.updateMany({ where: { id: d.segmentId, chartOfAccountId: coa.id }, data: { isRequired: d.isRequired } })).count === 0) return NextResponse.json({ error: "That part no longer exists" }, { status: 404 });
      details = { required: { from: !d.isRequired, to: d.isRequired } };
    } else {
      if ((await prisma.coaSegmentValue.updateMany({ where: { id: d.removeValueId, segment: { chartOfAccountId: coa.id } }, data: { isActive: false } })).count === 0) return NextResponse.json({ error: "That code no longer exists" }, { status: 404 });
      details = { codeRemoved: true };
    }
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "COA", entityId: coa.id, entityLabel: coa.name, details });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/coa/[id] PATCH", e); }
}

/** Only while nothing has been coded to it. */
export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const coa = await prisma.chartOfAccount.findFirst({ where: { id: (await params).id, organizationId: a.org.id }, select: { id: true, name: true, _count: { select: { requisitions: true, purchaseOrders: true } } } });
    if (!coa) return NextResponse.json({ error: "That chart of accounts no longer exists" }, { status: 404 });
    if (coa._count.requisitions + coa._count.purchaseOrders > 0 || (await Promise.all([prisma.requisitionLineItem.findFirst({ where: { glCoaId: coa.id }, select: { id: true } }), prisma.purchaseOrderLineItem.findFirst({ where: { glCoaId: coa.id }, select: { id: true } }), prisma.invoiceLine.findFirst({ where: { glCoaId: coa.id }, select: { id: true } })])).some(Boolean)) return NextResponse.json({ error: "Requests or orders already use this, so it can't be deleted. Stop offering it instead" }, { status: 409 });
    await prisma.chartOfAccount.delete({ where: { id: coa.id } });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "COA", entityId: coa.id, entityLabel: coa.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/coa/[id] DELETE", e); }
}
