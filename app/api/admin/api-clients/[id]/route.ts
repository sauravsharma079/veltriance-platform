import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import crypto from "crypto";
import { errorMessage } from "@/lib/errors";

const SHOW = { omit: { clientSecretHash: true }, include: { _count: { select: { tokens: true } } } } as const;

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const body = await req.json();
    const log = (entityLabel: string, details: Record<string, unknown>) => logAudit({ organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name, action: "UPDATED", entity: "API_CLIENT", entityId: id, entityLabel, details });

    if (body.rotate_secret) {
      const rawSecret = "vlt_secret_" + crypto.randomBytes(20).toString("hex");
      const secretHash = crypto.createHash("sha256").update(rawSecret).digest("hex");
      // A new secret is asked for when the old one may have leaked, so whatever it already unlocked stops working too.
      const client = await prisma.apiClient.update({ where: { id, organizationId: admin.organizationId }, data: { clientSecretHash: secretHash }, ...SHOW });
      await prisma.apiToken.updateMany({ where: { apiClientId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await log(client.name, { secretReplaced: true });
      return NextResponse.json({ client, client_secret: rawSecret });
    }

    // Toggle active
    if (typeof body.active !== "boolean") return NextResponse.json({ error: "Nothing to change" }, { status: 422 });
    const client = await prisma.apiClient.update({ where: { id, organizationId: admin.organizationId }, data: { active: body.active }, ...SHOW });
    await log(client.name, { active: body.active });
    return NextResponse.json({ client });
  } catch (e) {
    console.error("[api-clients PATCH]", errorMessage(e));
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}

export async function DELETE(_: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const gone = await prisma.apiClient.delete({ where: { id, organizationId: admin.organizationId } });
    await logAudit({ organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name, action: "DELETED", entity: "API_CLIENT", entityId: id, entityLabel: gone.name });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}
