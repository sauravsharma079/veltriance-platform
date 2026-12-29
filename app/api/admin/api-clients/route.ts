import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import crypto from "crypto";
import { errorMessage } from "@/lib/errors";

/** The stored hash of a client's secret never leaves the server. */
const HIDE = { clientSecretHash: true } as const;

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const clients = await prisma.apiClient.findMany({ where: { organizationId: admin.organizationId }, orderBy: { createdAt: "desc" }, omit: HIDE, include: { _count: { select: { tokens: true } } } });
  return NextResponse.json({ clients });
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const body = await req.json();
    const { name, description, scopes } = body;
    if (!name?.trim()) return NextResponse.json({ error: "Name required" }, { status: 400 });

    const rawClientId = "vlt_client_" + crypto.randomBytes(12).toString("hex");
    const rawSecret   = "vlt_secret_"  + crypto.randomBytes(20).toString("hex");
    const secretHash  = crypto.createHash("sha256").update(rawSecret).digest("hex");

    const client = await prisma.apiClient.create({
      omit: HIDE, include: { _count: { select: { tokens: true } } },
      data: { organizationId: admin.organizationId, name: name.trim(), description: description || null, clientId: rawClientId, clientSecretHash: secretHash, scopes: Array.isArray(scopes) ? scopes : [], active: true },
    });

    await logAudit({
      organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name,
      action: "CREATED", entity: "API_CLIENT", entityId: client.id, entityLabel: name.trim(),
    });

    // Return both nested and flat format — page uses d.client_id and d.client_secret
    return NextResponse.json({
      client,
      client_id: rawClientId,
      client_secret: rawSecret,
    }, { status: 201 });
  } catch (e) {
    console.error("[api-clients POST]", errorMessage(e));
    return NextResponse.json({ error: errorMessage(e, "Failed to create client") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await req.json();
    const existing = await prisma.apiClient.findFirst({ where: { id, organizationId: admin.organizationId } });
    await prisma.apiClient.delete({ where: { id, organizationId: admin.organizationId } });
    if (existing) {
      await logAudit({
        organizationId: admin.organizationId, userId: admin.profile.id, userName: admin.profile.name,
        action: "DELETED", entity: "API_CLIENT", entityId: id, entityLabel: existing.name,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) { return NextResponse.json({ error: errorMessage(e) }, { status: 500 }); }
}
