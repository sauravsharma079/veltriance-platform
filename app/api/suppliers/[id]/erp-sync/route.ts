import { NextRequest, NextResponse } from "next/server";
import { supplierAccess } from "@/lib/supplier-access";
import { logAudit } from "@/lib/audit";
import { connectedErp, syncSupplierAndLog } from "@/lib/erp/sync";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const c = await supplierAccess(id, "manage");
  if ("error" in c) return c.error;


  const body = await req.json().catch(() => ({}));
  const integration = (typeof body?.integrationId === "string" ? await connectedErp(c.org.id, body.integrationId) : null) ?? await connectedErp(c.org.id);
  if (!integration) return NextResponse.json({ error: "No ERP is connected yet. An Admin can connect one under Integrations." }, { status: 422 });

  const result = await syncSupplierAndLog(id, integration.id);
  await logAudit({ organizationId: c.org.id, userId: c.profile.id, userName: c.profile.name, action: "SENT", entity: "SUPPLIER", entityId: id, entityLabel: c.supplier.name, details: { method: integration.name, ok: result.ok } });
  return NextResponse.json({ ...result, ...(!result.ok && { error: result.message }) }, { status: result.ok ? 200 : 502 });
}
