import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { namedIn, reviewersSchema, tidy, type Reviewers } from "@/lib/code-reviewers";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { listLabel, ROLE_KEYS } from "@/lib/settings-words";
import { outsideWorkspace } from "@/lib/workspace-refs";

/** Everyone reads these: they fill the choices on request forms. */
export async function GET(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ROLE_KEYS });
    if ("error" in a) return a.error;
    const type = req.nextUrl.searchParams.get("type");
    return NextResponse.json({ lookups: await prisma.lookup.findMany({ where: { organizationId: a.org.id, active: true, ...(type && { type }) }, orderBy: [{ type: "asc" }, { sortOrder: "asc" }] }) });
  } catch (e) { return failed("admin/lookups GET", e); }
}

const schema = z.object({
  type: z.string("Choose a list").trim().toUpperCase().transform(s => s.replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "")).pipe(z.string().min(2, "Give the list a name").max(40, "That list name is too long")),
  label: z.string("Give it a name").trim().min(1, "Give it a name").max(160, "That name is too long"),
  code: z.string().trim().toUpperCase().max(60, "That code is too long").nullable().optional(),
  parentCode: z.string().trim().toUpperCase().nullable().optional().transform(v => v || null),
  reviewers: reviewersSchema.nullable().optional(),
});

/** Adds one value. Without a code, one is made from its name. */
export async function POST(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const { type, label, parentCode } = parsed.data, organizationId = a.org.id, reviewers = tidy(parsed.data.reviewers as Reviewers | null), outside = await outsideWorkspace(organizationId, namedIn(reviewers));
    if (outside) return NextResponse.json({ error: outside }, { status: 422 });
    const all = await prisma.lookup.findMany({ where: { organizationId, type }, select: { code: true, label: true, parentCode: true, sortOrder: true } });
    if (type !== "COMMODITY" && all.some(l => l.label.toLowerCase() === label.toLowerCase())) return NextResponse.json({ error: `"${label}" is already on this list` }, { status: 409 });
    if (parentCode) {
      const parent = type === "COMMODITY" && all.find(l => l.code === parentCode), above = parent && parent.parentCode ? all.find(l => l.code === parent.parentCode) : null;
      if (!parent) return NextResponse.json({ error: "The code it belongs under no longer exists" }, { status: 422 });
      if (above?.parentCode) return NextResponse.json({ error: "Commodity codes go three levels deep at most" }, { status: 422 });
    }
    const codes = new Set(all.map(l => l.code)), base = label.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || type.slice(0, 3);
    let code = parsed.data.code || base;
    if (parsed.data.code) { if (codes.has(code)) return NextResponse.json({ error: `The code ${code} is already on this list` }, { status: 409 }); }
    else for (let n = 2; codes.has(code); n++) code = `${base}-${n}`;
    const lookup = await prisma.lookup.create({ data: { organizationId, type, code, label, parentCode, ...(reviewers && { reviewers }), sortOrder: Math.max(0, ...all.map(l => l.sortOrder)) + 1 } });
    await logAudit({ organizationId, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "LOOKUP", entityId: lookup.id, entityLabel: `${label} (${listLabel(type)})` });
    return NextResponse.json({ lookup }, { status: 201 });
  } catch (e) { return failed("admin/lookups POST", e); }
}
