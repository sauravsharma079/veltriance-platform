import { NextRequest, NextResponse } from "next/server";
import { failed } from "@/lib/api-error";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { MAX_FILES, requestFiles } from "@/lib/request-files";
import { sniffFile, storeRequestFile, validateFile } from "@/lib/supabase/storage";

/** Adds a quote, a drawing or anything else an approver should see. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const a = await requestFiles((await ctx.params).id);
    if ("error" in a) return a.error;
    if (!a.mayAdd) return NextResponse.json({ error: "Only the person who made this request, Procurement or an Admin can add files to it" }, { status: 403 });
    const form = await req.formData().catch(() => null), file = form?.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file first" }, { status: 400 });
    const bytes = new Uint8Array(await file.arrayBuffer()), kind = sniffFile(bytes), valid = validateFile(kind?.type ?? file.type, file.size);
    if (!valid.ok || !kind) return NextResponse.json({ error: valid.error ?? "Only PDF, JPG, and PNG files are accepted." }, { status: 422 });
    if ((await prisma.attachment.count({ where: { requisitionId: a.request.id } })) >= MAX_FILES) return NextResponse.json({ error: `A request can have at most ${MAX_FILES} files` }, { status: 422 });
    const path = await storeRequestFile({ organizationId: a.org.id, requestId: a.request.id, bytes, type: kind.type, ext: kind.ext });
    if (!path) return NextResponse.json({ error: "The file couldn't be saved. Please try again" }, { status: 502 });
    const name = file.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 150) || `file.${kind.ext}`;
    const saved = await prisma.attachment.create({ data: { requisitionId: a.request.id, fileName: name, fileUrl: path }, select: { id: true, fileName: true } });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "UPDATED", entity: "REQUISITION", entityId: a.request.id, entityLabel: a.request.requisitionNumber, details: { fileAdded: name } });
    return NextResponse.json({ file: saved }, { status: 201 });
  } catch (e) { return failed("requisitions/attachments POST", e); }
}
