import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { namedIn, readReviewers, reviewersSchema, tidy, type Reviewers } from "@/lib/code-reviewers";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { codeValue } from "@/lib/rule-conditions";
import { everBooked, reword, ruleOnChart } from "@/lib/settings-checks";
import { outsideWorkspace } from "@/lib/workspace-refs";

type P = { params: Promise<{ id: string }> };
const who = reviewersSchema.nullable();
const toggle = z.strictObject({ isActive: z.boolean() });
const chart = z.strictObject({
  name: z.string("Give it a name").trim().min(1, "Give it a name").max(120, "That name is too long"), code: z.string("Give it a code").trim().toUpperCase().min(1, "Give it a code").max(40, "That code is too long"),
  currency: z.string("Choose a currency").trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"), companyCode: z.string().trim().max(160).nullable().optional().transform(v => v || null), reviewers: who.optional(),
});
const part = z.strictObject({ segmentId: z.string(), isRequired: z.boolean().optional(), name: z.string().trim().min(1, "Give this part a name").max(80, "That name is too long").optional() });
const value = z.strictObject({ valueId: z.string(), code: z.string("Give it a code").trim().min(1, "Give it a code").max(60, "That code is too long"), description: z.string("Say what the code is for").trim().min(1, "Say what the code is for").max(160, "That description is too long"), reviewers: who.optional() });
const noPart = z.strictObject({ removeSegmentId: z.string() }), noValue = z.strictObject({ removeValueId: z.string() });
type Change = z.infer<typeof toggle> | z.infer<typeof chart> | z.infer<typeof part> | z.infer<typeof value> | z.infer<typeof noPart> | z.infer<typeof noValue>;
/** What's sent says which of these it is, so the message is about the one that was meant. */
const shapeOf = (b: object): z.ZodType<Change> => ("isActive" in b ? toggle : "valueId" in b ? value : "segmentId" in b ? part : "removeSegmentId" in b ? noPart : "removeValueId" in b ? noValue : chart);
const no = (error: string, status = 409) => NextResponse.json({ error }, { status });

/** Changes the chart, one part of its codes or one code, or takes a part or a code away. What's already booked keeps its codes. */
export async function PATCH(req: NextRequest, { params }: P) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const organizationId = a.org.id, coa = await prisma.chartOfAccount.findFirst({ where: { id: (await params).id, organizationId } });
    if (!coa) return no("That chart of accounts no longer exists", 404);
    const body = await req.json().catch(() => null), parsed = shapeOf(body && typeof body === "object" ? body : {}).safeParse(body);
    if (!parsed.success) return no(problem(parsed.error), 422);
    const d = parsed.data, reviewers = "reviewers" in d && d.reviewers !== undefined ? tidy(d.reviewers as Reviewers | null) : undefined, outside = await outsideWorkspace(organizationId, namedIn(reviewers));
    if (outside) return no(outside, 422);
    const kept = reviewers === undefined ? {} : { reviewers: reviewers ?? Prisma.DbNull };
    let details: Record<string, unknown>;
    if ("isActive" in d) { await prisma.chartOfAccount.update({ where: { id: coa.id }, data: d }); details = { active: { from: !d.isActive, to: d.isActive } }; }
    else if ("currency" in d) {
      if (d.code !== coa.code && await prisma.chartOfAccount.findFirst({ where: { organizationId, id: { not: coa.id }, code: d.code }, select: { id: true } })) return no(`The code ${d.code} is already used`);
      await prisma.chartOfAccount.update({ where: { id: coa.id }, data: { name: d.name, code: d.code, currency: d.currency, companyCode: d.companyCode, ...kept } });
      details = Object.fromEntries((["name", "code", "currency", "companyCode"] as const).filter(k => (coa[k] ?? null) !== d[k]).map(k => [k, { from: coa[k], to: d[k] }]));
      if (reviewers !== undefined && JSON.stringify(reviewers) !== JSON.stringify(readReviewers(coa.reviewers))) details.reviewersChanged = true;
    } else if ("segmentId" in d) {
      const part = await prisma.coaSegment.findFirst({ where: { id: d.segmentId, chartOfAccountId: coa.id } });
      if (!part) return no("That part no longer exists", 404);
      if (d.name && await prisma.coaSegment.findFirst({ where: { chartOfAccountId: coa.id, id: { not: part.id }, name: { equals: d.name, mode: "insensitive" } }, select: { id: true } })) return no(`This chart already has a part called "${d.name}"`);
      await prisma.coaSegment.update({ where: { id: part.id }, data: { isRequired: d.isRequired, name: d.name } });
      details = { ...(d.isRequired !== undefined && d.isRequired !== part.isRequired && { required: { from: part.isRequired, to: d.isRequired } }), ...(d.name && d.name !== part.name && { name: { from: part.name, to: d.name } }) };
    } else if ("removeSegmentId" in d) {
      const part = await prisma.coaSegment.findFirst({ where: { id: d.removeSegmentId, chartOfAccountId: coa.id } });
      if (!part) return no("That part no longer exists", 404);
      const rule = await ruleOnChart(organizationId, coa.id, part.position);
      if (rule) return no(`"${part.name}" can't be deleted while ${rule} looks at it. Change that first`);
      // Codes are filed by their place in the chart. With the place gone, what's already booked could no longer be read.
      if (await everBooked(coa.id, part.position)) return no(`Requests or orders are already booked with a ${part.name}, so it can't be deleted. Untick "Has to be filled in" instead`);
      await prisma.coaSegment.delete({ where: { id: part.id } });
      details = { partRemoved: part.name };
    } else if ("valueId" in d) {
      const v = await prisma.coaSegmentValue.findFirst({ where: { id: d.valueId, segment: { chartOfAccountId: coa.id } }, include: { segment: { select: { position: true } } } });
      if (!v) return no("That code no longer exists", 404);
      const other = d.code === v.code ? null : await prisma.coaSegmentValue.findFirst({ where: { segmentId: v.segmentId, code: d.code } });
      if (other) return no(other.isActive ? `The code ${d.code} is already here` : `The code ${d.code} was used before and deleted. Add it again instead`);
      await prisma.$transaction(async tx => {
        if (d.code !== v.code) await reword(tx, organizationId, (c, x) => (c.field === "code" && x === codeValue(coa.id, v.segment.position, v.code) ? codeValue(coa.id, v.segment.position, d.code) : undefined));
        await tx.coaSegmentValue.update({ where: { id: v.id }, data: { code: d.code, description: d.description, ...kept } });
      });
      details = { codeChanged: d.code === v.code ? v.code : `${v.code} to ${d.code}` };
    } else {
      const v = await prisma.coaSegmentValue.findFirst({ where: { id: d.removeValueId, segment: { chartOfAccountId: coa.id } }, include: { segment: { select: { position: true } } } });
      if (!v) return no("That code no longer exists", 404);
      const rule = await ruleOnChart(organizationId, coa.id, v.segment.position, v.code);
      if (rule) return no(`${v.code} can't be deleted while ${rule} looks at it. Change that first`);
      // One that's on a request stays readable there. One that never was goes for good.
      if (await everBooked(coa.id, v.segment.position, v.code)) await prisma.coaSegmentValue.update({ where: { id: v.id }, data: { isActive: false } }); else await prisma.coaSegmentValue.delete({ where: { id: v.id } });
      details = { codeRemoved: v.code };
    }
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "COA", entityId: coa.id, entityLabel: coa.name, details });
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
    const rule = await ruleOnChart(a.org.id, coa.id);
    if (rule) return no(`"${coa.name}" can't be deleted while ${rule} looks at it. Change that first`);
    await prisma.chartOfAccount.delete({ where: { id: coa.id } });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "COA", entityId: coa.id, entityLabel: coa.name });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/coa/[id] DELETE", e); }
}
