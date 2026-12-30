import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { budgetRow, budgetSchema } from "@/lib/budget-schema";
import { problem } from "@/lib/errors";
import { day } from "@/lib/format";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: "This budget no longer exists" }, { status: 404 });
/** Either switched on or off, or saved again in full. */
const patch = z.union([z.object({ active: z.boolean() }).strict(), budgetSchema]);

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const [{ id }, body] = await Promise.all([ctx.params, req.json().catch(() => null)]);
  const parsed = patch.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: problem(budgetSchema.safeParse(body).error ?? parsed.error) }, { status: 422 });
  const old = await prisma.budget.findFirst({ where: { id, organizationId: a.org.id } });
  if (!old) return gone();
  const data = "active" in parsed.data ? parsed.data : budgetRow(parsed.data);
  await prisma.budget.update({ where: { id }, data });
  const plain = (v: unknown) => (v instanceof Date ? day(v) : v !== null && typeof v === "object" ? Number(v) : v ?? null);
  const details = Object.fromEntries(Object.entries(data).flatMap(([k, v]) => { const from = plain(old[k as keyof typeof old]), to = plain(v); return from === to ? [] : [[k, { from, to }]]; }));
  if (Object.keys(details).length) await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "BUDGET", entityId: id, entityLabel: "name" in data ? data.name : old.name, details });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const { id } = await ctx.params, old = await prisma.budget.findFirst({ where: { id, organizationId: a.org.id }, select: { name: true } });
  if (!old || (await prisma.budget.deleteMany({ where: { id, organizationId: a.org.id } })).count === 0) return gone();
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "BUDGET", entityId: id, entityLabel: old.name });
  return NextResponse.json({ ok: true });
}
