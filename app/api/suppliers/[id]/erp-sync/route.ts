import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { logAudit } from "@/lib/audit";
import { INTEGRATION_CATALOG } from "@/lib/integrations-catalog";
import { syncSupplierAndLog } from "@/lib/erp/sync";


const ERP_KEYS = new Set(INTEGRATION_CATALOG.filter(d => d.category === "erp").map(d => d.key));

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const c = await supplierAccess(id, "manage");
  if ("error" in c) return c.error;


  const body = await req.json().catch(() => ({}));
  let integration = body.integrationId
    ? await prisma.integration.findFirst({ where: { id: body.integrationId, organizationId: c.org.id } })
    : null;

  if (integration && !ERP_KEYS.has(integration.key)) integration = null;
  if (!integration) {
    const connected = await prisma.integration.findMany({ where: { organizationId: c.org.id, status: "CONNECTED" } });
    integration = connected.find(i => ERP_KEYS.has(i.key)) ?? null;
  }
  if (!integration) return NextResponse.json({ error: "No ERP is connected yet. An Admin can connect one under Integrations." }, { status: 422 });

  const result = await syncSupplierAndLog(id, integration.id);
  await logAudit({ organizationId: c.org.id, userId: c.profile.id, userName: c.profile.name, action: "SENT", entity: "SUPPLIER", entityId: id, entityLabel: c.supplier.name, details: { method: integration.name, ok: result.ok } });
  return NextResponse.json({ ...result, ...(!result.ok && { error: result.message }) }, { status: result.ok ? 200 : 502 });
}
