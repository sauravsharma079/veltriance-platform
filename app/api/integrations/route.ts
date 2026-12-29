import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { orgAccess } from "@/lib/org-access";
import { logAudit } from "@/lib/audit";
import { INTEGRATION_CATALOG, canConnect } from "@/lib/integrations-catalog";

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

/** Connects a system, or replaces its credentials. Supplier records, bank details included, are sent to the address given here, so it's for Admins. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN"] });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const { key, config } = parsed.data;
  const def = INTEGRATION_CATALOG.find(d => d.key === key);
  if (!def) return NextResponse.json({ error: "Unknown integration" }, { status: 400 });
  if (!canConnect(key)) return NextResponse.json({ error: `${def.name} isn't available yet.` }, { status: 422 });
  const missing = def.fields.filter(f => f.required && !config[f.key]?.trim());
  if (missing.length > 0) return NextResponse.json({ error: `Missing required fields: ${missing.map(f => f.label).join(", ")}` }, { status: 422 });

  const integration = await prisma.integration.upsert({
    where: { organizationId_key: { organizationId: a.org.id, key } }, omit: { config: true },
    create: { key, name: def.name, organizationId: a.org.id, status: "CONNECTED", config },
    update: { status: "CONNECTED", config, lastError: null },
  });
  await prisma.integrationLog.create({ data: { integrationId: integration.id, level: "INFO", event: "CONNECTED", message: `Connection details for ${def.name} saved` } });
  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "INTEGRATION", entityId: integration.id, entityLabel: def.name, details: { connected: true } });
  return NextResponse.json({ integration }, { status: 201 });
}
