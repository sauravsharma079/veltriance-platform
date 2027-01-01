import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { requestFiles } from "@/lib/request-files";
import { openRequestFile, removeRequestFile } from "@/lib/supabase/storage";

type P = { params: Promise<{ id: string; fileId: string }> };

/** Opens a file for someone who can see the request, on a link that stops working a minute later. */
export async function GET(_req: NextRequest, { params }: P) {
  const { id, fileId } = await params, a = await requestFiles(id);
  if ("error" in a) return a.error;
  const file = await prisma.attachment.findFirst({ where: { id: fileId, requisitionId: a.request.id }, select: { fileUrl: true } });
  const url = file && await openRequestFile(file.fileUrl, { organizationId: a.org.id, requestId: a.request.id });
  return url ? NextResponse.redirect(url) : NextResponse.json({ error: "This file isn't available" }, { status: 404 });
}

/** Only while it's a draft. Once people have decided with a file in front of them, it stays. */
export async function DELETE(_req: NextRequest, { params }: P) {
  try {
    const { id, fileId } = await params, a = await requestFiles(id);
    if ("error" in a) return a.error;
    if (!a.mayRemove) return NextResponse.json({ error: "Files stay with a request once it's been submitted" }, { status: 403 });
    const file = await prisma.attachment.findFirst({ where: { id: fileId, requisitionId: a.request.id } });
    if (!file) return NextResponse.json({ error: "That file is no longer there" }, { status: 404 });
    await prisma.attachment.delete({ where: { id: file.id } });
    await removeRequestFile(file.fileUrl, { organizationId: a.org.id, requestId: a.request.id });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "REQUISITION", entityId: a.request.id, entityLabel: a.request.requisitionNumber, details: { fileRemoved: file.fileName } });
    return NextResponse.json({ ok: true });
  } catch (e) { return failed("requisitions/attachments DELETE", e); }
}
