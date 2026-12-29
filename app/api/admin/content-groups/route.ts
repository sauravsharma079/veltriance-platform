import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { getCurrentOrganization } from "@/lib/tenant";
import { requireAdmin } from "@/lib/api-auth";
import { failed } from "@/lib/api-error";

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
  return NextResponse.json({ groups: await prisma.contentGroup.findMany({ where: { organizationId: admin.organizationId }, orderBy: { name: "asc" } }) });
}

// Was missing entirely, same as roles/route.ts — AdminAgent's "Create content group"
// flow always hit a 405 since only [id]/route.ts (edit/delete) existed.
export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "You don't have permission to do this" }, { status: 403 });
    const body = await req.json();
    if (!body.name?.trim()) return NextResponse.json({ error: "name is required" }, { status: 400 });
    const group = await prisma.contentGroup.create({
      data: {
        organizationId: admin.organizationId,
        name: body.name.trim(),
        description: body.description || null,
        color: body.color || "#4a2545",
      },
    });
    return NextResponse.json({ group }, { status: 201 });
  } catch (e) {
    if (e?.code === "P2002") return NextResponse.json({ error: "A content group with this name already exists" }, { status: 409 });
    return failed("admin/content-groups POST", e);
  }
}
