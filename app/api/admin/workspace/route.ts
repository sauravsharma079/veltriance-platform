import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { CURRENCIES } from "@/lib/currencies";
import { problem } from "@/lib/errors";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";

const days = (what: string) => z.number(`Choose how many days before ${what}`).int(`Choose whole days before ${what}`).min(1, `Choose at least 1 day before ${what}`).max(30, `Choose at most 30 days before ${what}`);
const schema = z.object({ name: z.string().trim().min(2, "Give the workspace a name").max(80, "That name is too long"), reportingCurrency: z.string().refine(c => CURRENCIES.includes(c), "Choose a currency from the list").optional(), reminderDays: days("a reminder"), escalationDays: days("telling someone else") })
  .refine(d => d.escalationDays > d.reminderDays, "Remind the approver first, and tell someone else later");

/** The workspace's name, the currency its totals are shown in, and how long an approval may wait. Reminders go out once a day, so whole days are all that can be promised. */
export async function PATCH(req: NextRequest) {
  try {
    const a = await orgAccess({ roles: ["ADMIN"] });
    if ("error" in a) return a.error;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
    const d = parsed.data, next = { name: d.name, ...(d.reportingCurrency && { reportingCurrency: d.reportingCurrency }), approvalReminderHours: d.reminderDays * 24, approvalEscalationHours: d.escalationDays * 24 };
    const changed = Object.fromEntries((Object.keys(next) as (keyof typeof next)[]).filter(k => a.org[k] !== next[k]).map(k => [k, { from: a.org[k], to: next[k] }]));
    if (Object.keys(changed).length === 0) return NextResponse.json({ ok: true });
    await prisma.organization.update({ where: { id: a.org.id }, data: next });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "WORKSPACE", entityId: a.org.id, entityLabel: d.name, details: changed });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("admin/workspace PATCH", e); }
}
