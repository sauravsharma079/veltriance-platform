import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { namedIn, reviewersSchema, tidy, type Reviewers } from "@/lib/code-reviewers";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";

const text = z.string().trim().max(160).nullable().optional().transform(v => v || null);
const chart = z.object({
  type: z.literal("coa"), name: z.string("Give it a name").trim().min(1, "Give it a name").max(120), code: z.string("Give it a code").trim().toUpperCase().min(1, "Give it a code").max(40),
  currency: z.string("Choose a currency").trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"), companyCode: text, reviewers: reviewersSchema.nullable().optional(), taxType: text, taxRegNumber: text, billingCity: text, billingCountry: text,
});
const part = z.object({ type: z.literal("segment"), coaId: z.string(), name: z.string("Give this part a name").trim().min(1, "Give this part a name").max(80), isRequired: z.boolean().default(false), linkedLookupType: text });
const value = z.object({ type: z.literal("value"), segmentId: z.string(), code: z.string("Give it a code").trim().min(1, "Give it a code").max(60), description: z.string("Say what the code is for").trim().min(1, "Say what the code is for").max(160), reviewers: reviewersSchema.nullable().optional() });
const schema = z.discriminatedUnion("type", [chart, part, value], "Check the form and try again");

/** Adds a chart of accounts, a part of its codes, or one code. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data, organizationId = a.org.id, reviewers = "reviewers" in d ? tidy(d.reviewers as Reviewers | null) : null, outside = await outsideWorkspace(organizationId, namedIn(reviewers)), kept = reviewers ? { reviewers } : {};
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    const log = (action: "CREATED" | "UPDATED", id: string, name: string, details?: Record<string, unknown>) => logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action, entity: "COA", entityId: id, entityLabel: name, details });
    if (d.type === "coa") {
      const { type: _, reviewers: _who, ...data } = d;
      if (await prisma.chartOfAccount.findFirst({ where: { organizationId, code: d.code }, select: { id: true } })) return NextResponse.json({ error: `The code ${d.code} is already used` }, { status: 409 });
      const coa = await prisma.chartOfAccount.create({ data: { ...data, ...kept, organizationId } });
      await log("CREATED", coa.id, coa.name);
      return NextResponse.json({ coa }, { status: 201 });
    }
    if (d.type === "segment") {
      const coa = await prisma.chartOfAccount.findFirst({ where: { id: d.coaId, organizationId }, include: { segments: { select: { position: true, name: true } } } });
      if (!coa) return NextResponse.json({ error: "That chart of accounts no longer exists" }, { status: 404 });
      if (coa.segments.some(s => s.name.toLowerCase() === d.name.toLowerCase())) return NextResponse.json({ error: `This chart already has a part called "${d.name}"` }, { status: 409 });
      // Codes already on requests are filed by position, so a position is never handed out twice.
      const position = Math.max(0, ...coa.segments.map(s => s.position)) + 1;
      if (position > 5) return NextResponse.json({ error: "An account code can have at most five parts" }, { status: 422 });
      const segment = await prisma.coaSegment.create({ data: { chartOfAccountId: coa.id, position, name: d.name, isRequired: d.isRequired, linkedLookupType: d.linkedLookupType } });
      await log("UPDATED", coa.id, coa.name, { partAdded: segment.name });
      return NextResponse.json({ segment }, { status: 201 });
    }
    const segment = await prisma.coaSegment.findFirst({ where: { id: d.segmentId, chartOfAccount: { organizationId } }, include: { chartOfAccount: { select: { id: true, name: true } } } });
    if (!segment) return NextResponse.json({ error: "That part no longer exists" }, { status: 404 });
    if (segment.linkedLookupType) return NextResponse.json({ error: "This part takes its codes from a list. Add the code there" }, { status: 422 });
    const same = await prisma.coaSegmentValue.findUnique({ where: { segmentId_code: { segmentId: segment.id, code: d.code } } });
    if (same?.isActive) return NextResponse.json({ error: `The code ${d.code} is already here` }, { status: 409 });
    const saved = same ? await prisma.coaSegmentValue.update({ where: { id: same.id }, data: { isActive: true, description: d.description, ...kept } }) : await prisma.coaSegmentValue.create({ data: { segmentId: segment.id, code: d.code, description: d.description, ...kept } });
    await log("UPDATED", segment.chartOfAccount.id, segment.chartOfAccount.name, { codeAdded: d.code });
    return NextResponse.json({ value: saved }, { status: 201 });
  } catch (e) { return failed("admin/coa POST", e); }
}
