import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { logAudit } from "@/lib/audit";
import { LINKED_KEYS } from "@/lib/integrations-catalog";
import { sendEveryone } from "@/lib/integrations/deliver";

export const maxDuration = 60;

/** Sends every approved supplier who isn't there yet, and whatever was refused before. Answers after a while with how many are left, so it can be asked again. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const to = await prisma.integration.findFirst({ where: { id: (await params).id, organizationId: a.org.id, key: { in: LINKED_KEYS } }, select: { id: true, key: true, name: true, organizationId: true, config: true, status: true } });
  if (!to) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (to.status !== "CONNECTED") return NextResponse.json({ error: `${to.name} is paused. Resume it first.` }, { status: 409 });
  const r = await sendEveryone(to);
  if (r.sent || r.failed) await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "SENT", entity: "INTEGRATION", entityId: to.id, entityLabel: to.name, details: { sent: r.sent, ...(r.failed && { notSent: r.failed }) } });
  return NextResponse.json(r);
}
