import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/api-auth";
import { SCOPES } from "@/lib/settings-words";
import { logAudit } from "@/lib/audit";
import crypto from "crypto";
import { failed } from "@/lib/api-error";

/** The stored hash of a client's secret never leaves the server. */
const HIDE = { clientSecretHash: true } as const;

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
  const clients = await prisma.apiClient.findMany({ where: { organizationId: admin.organizationId }, orderBy: { createdAt: "desc" }, omit: HIDE, include: { _count: { select: { tokens: true } } } });
  return NextResponse.json({ clients });
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
    const body = await req.json();
    const { name, description, scopes } = body;
    if (typeof name !== "string" || !name.trim()) return NextResponse.json({ error: "Say what will connect" }, { status: 422 });
    if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some(s => !(s in SCOPES))) return NextResponse.json({ error: "Choose at least one thing it may do" }, { status: 422 });

    const rawClientId = "vlt_client_" + crypto.randomBytes(12).toString("hex");
    const rawSecret   = "vlt_secret_"  + crypto.randomBytes(20).toString("hex");
    const secretHash  = crypto.createHash("sha256").update(rawSecret).digest("hex");

    const client = await prisma.apiClient.create({
      omit: HIDE, include: { _count: { select: { tokens: true } } },
      data: { organizationId: admin.organizationId, name: name.trim(), description: description || null, clientId: rawClientId, clientSecretHash: secretHash, scopes: [...new Set<string>(scopes)], active: true },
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
    return failed("admin/api-clients POST", e, "The client couldn't be created. Please try again");
  }
}
