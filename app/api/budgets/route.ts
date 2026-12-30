import { NextRequest, NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { budgetRow, budgetSchema } from "@/lib/budget-schema";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = budgetSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const budget = await prisma.budget.create({ data: { organizationId: a.org.id, ...budgetRow(parsed.data) } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "CREATED", entity: "BUDGET", entityId: budget.id, entityLabel: budget.name, details: { amount: parsed.data.amount, currency: budget.currency, hardStop: budget.hardStop } });
  return NextResponse.json({ budget }, { status: 201 });
}
