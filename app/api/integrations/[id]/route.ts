import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { logAudit } from "@/lib/audit";
import { INTEGRATION_CATALOG } from "@/lib/integrations-catalog";

type P = { params: Promise<{ id: string }> };

// The audit trail is stored in the same table. Only real connections can be reached here, so nobody can
// open, alter or delete the trail by its id.
const mine = (id: string, organizationId: string) => ({ id, organizationId, key: { in: INTEGRATION_CATALOG.map(d => d.key) } });

export async function GET(_req: NextRequest, { params }: P) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const integration = await prisma.integration.findFirst({ where: mine((await params).id, a.org.id), omit: { config: true }, include: { logs: { orderBy: { createdAt: "desc" }, take: 50 } } });
  if (!integration) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ integration });
}

const schema = z.object({
  status: z.enum(["CONNECTED", "PAUSED", "DISCONNECTED"]).optional(),
  logEvent: z.object({ level: z.enum(["INFO", "SUCCESS", "WARN", "ERROR"]).default("INFO"), event: z.string().trim().min(1).max(60), message: z.string().trim().max(500) }).optional(),
});

/** Credentials are only ever replaced as a whole, by connecting again. */
export async function PATCH(req: NextRequest, { params }: P) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const existing = await prisma.integration.findFirst({ where: mine(id, a.org.id), select: { id: true, name: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { status, logEvent } = parsed.data;
  const integration = await prisma.integration.update({ where: { id }, omit: { config: true }, data: { ...(status && { status }), ...(status === "CONNECTED" && { lastSyncAt: new Date() }) } });
  if (logEvent) await prisma.integrationLog.create({ data: { integrationId: id, ...logEvent, meta: { by: a.profile.name } } });
  if (status) await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "INTEGRATION", entityId: id, entityLabel: existing.name, details: { status } });
  return NextResponse.json({ integration });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const { id } = await params;
  const existing = await prisma.integration.findFirst({ where: mine(id, a.org.id), select: { id: true, name: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await prisma.integration.delete({ where: { id } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "DELETED", entity: "INTEGRATION", entityId: id, entityLabel: existing.name });
  return NextResponse.json({ success: true });
}
