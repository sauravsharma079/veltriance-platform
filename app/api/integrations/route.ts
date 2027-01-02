import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { logAudit } from "@/lib/audit";
import { INTEGRATION_CATALOG, defOf } from "@/lib/integrations-catalog";
import { isElsewhere, settle } from "@/lib/integrations/config";
import { seal, unseal } from "@/lib/integrations/vault";

/** What's connected and how it's doing. The stored credentials are never sent back, to anyone. */
export async function GET() {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const connected = await prisma.integration.findMany({
    where: { organizationId: a.org.id, key: { in: INTEGRATION_CATALOG.map(d => d.key) } }, omit: { config: true },
    include: { logs: { orderBy: { createdAt: "desc" }, take: 5 } },
  });
  const byKey = new Map(connected.map(c => [c.key, c]));
  const integrations = INTEGRATION_CATALOG.map(def => {
    const c = byKey.get(def.key);
    return {
      ...def, id: c?.id ?? null, status: c?.status ?? "DISCONNECTED", lastSyncAt: c?.lastSyncAt ?? null, connectedAt: c?.createdAt ?? null,
      lastError: c?.lastError ?? null, syncCount: c?.syncCount ?? 0, errorCount: c?.errorCount ?? 0, logs: c?.logs ?? [],
    };
  });
  return NextResponse.json({ integrations, canEdit: a.profile.role === "ADMIN" });
}

const schema = z.object({ key: z.string(), config: z.record(z.string(), z.string().max(4000)).default({}) });

/** Connects a system, or changes its details. Company records are sent to the address given here, so it's for Admins. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const { key } = parsed.data, def = defOf(key);
  if (!def) return NextResponse.json({ error: "Unknown integration" }, { status: 400 });
  const where = { organizationId_key: { organizationId: a.org.id, key } }, was = await prisma.integration.findUnique({ where, select: { id: true, config: true } });
  const before = was ? unseal(was.config) : null, r = settle(def, parsed.data.config, before);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 422 });

  const config = seal(r.config);
  const integration = await prisma.integration.upsert({
    where, omit: { config: true },
    create: { key, name: def.name, organizationId: a.org.id, status: "CONNECTED", config },
    update: { name: def.name, status: "CONNECTED", config, lastError: null },
  });
  // Another company's books have nothing of ours yet. The same one gets another try at whatever it refused.
  const moved = !!was && (!before || isElsewhere(key, r.config, before));
  if (moved) await prisma.integrationLink.deleteMany({ where: { integrationId: integration.id } });
  else if (was) await prisma.integrationLink.updateMany({ where: { integrationId: integration.id, tries: { gt: 0 } }, data: { tries: 0 } });
  await prisma.integrationLog.create({ data: { integrationId: integration.id, level: "INFO", event: "CONNECTED", message: `Connection details saved by ${a.profile.name}` } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "INTEGRATION", entityId: integration.id, entityLabel: def.name, details: { connected: true, ...(moved && { company: "another one than before" }) } });
  return NextResponse.json({ integration }, { status: 201 });
}
