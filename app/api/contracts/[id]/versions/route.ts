import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { savedJustNow, tellSupplier } from "@/lib/contract-notify";
import { contractAccess } from "@/lib/contracts-access";
import { createVersion, VersionError } from "@/lib/contract-versions";
import { problem } from "@/lib/errors";

const schema = z.object({ body: z.string().min(1).max(200_000), changeNote: z.string().max(500).optional(), /** The version the writer started from. */ basedOn: z.number().int().optional() });

/** Save an edit as a new immutable version. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await contractAccess();
  if ("error" in a) return a.error;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const contract = await prisma.contract.findFirst({ where: { id, organizationId: a.org.id }, select: { id: true, contractNumber: true, title: true, currentVersion: true } });
  if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Saving over a version the writer never saw would silently undo it.
  if (parsed.data.basedOn && parsed.data.basedOn !== contract.currentVersion) return NextResponse.json({ error: "Someone saved a newer version while you were writing. Copy your changes, then reload the page to see theirs" }, { status: 409 });
  const recent = await savedJustNow(id);
  try {
    const version = await createVersion({ contractId: id, organizationId: a.org.id, body: parsed.data.body, changeNote: parsed.data.changeNote, source: "HUMAN", by: { id: a.profile.id, name: a.profile.name } });
    await logAudit({
      organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name,
      action: "UPDATED", entity: "CONTRACT", entityId: id, entityLabel: `${contract.contractNumber} ${contract.title}`,
      details: { version: version.versionNumber },
    });
    if (!recent) after(() => tellSupplier(id, "version"));
    return NextResponse.json({ version }, { status: 201 });
  } catch (e) {
    if (e instanceof VersionError) return NextResponse.json({ error: e.message }, { status: 422 });
    throw e;
  }
}
