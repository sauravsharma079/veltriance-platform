import { NextRequest, NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { mayAttach } from "@/lib/invoice-rules";
import { prisma } from "@/lib/prisma";
import { sniffFile, storeInvoiceFile, validateFile } from "@/lib/supabase/storage";

type Target = { id: string; organizationId: string; status: string; filePath: string | null; internalNumber: string; invoiceNumber: string };

/** Stores the original against an invoice. The caller has already checked that this person may touch this invoice. */
export async function attachInvoiceFile(req: NextRequest, inv: Target, actor: { id?: string; name: string }): Promise<NextResponse> {
  const no = (status: number, error: string) => NextResponse.json({ error }, { status });
  if (!mayAttach({ status: inv.status, hasFile: !!inv.filePath })) return no(422, inv.filePath ? "This invoice has been decided on, so its original can't be changed" : "This invoice was rejected, so nothing can be added to it");
  const file = (await req.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return no(422, "Choose a file to upload");
  const bytes = new Uint8Array(await file.arrayBuffer()), kind = sniffFile(bytes);
  const size = validateFile(kind?.type ?? "", bytes.byteLength);
  if (!kind || !size.ok) return no(422, bytes.byteLength === 0 ? "That file is empty" : size.error ?? "Only PDF, JPG and PNG files are accepted");

  const path = await storeInvoiceFile({ organizationId: inv.organizationId, invoiceId: inv.id, bytes, ...kind });
  if (!path) return no(502, "The file couldn't be stored. Try again");
  // Only if it's still as we found it, so a decision or another upload made meanwhile wins. An earlier original stays in storage.
  const name = file.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(-150) || `invoice.${kind.ext}`;
  const done = await prisma.invoice.updateMany({ where: { id: inv.id, status: inv.status as never, filePath: inv.filePath }, data: { filePath: path, fileName: name, fileType: kind.type } });
  if (done.count === 0) return no(409, "This invoice was just changed by someone else. Reload and try again");
  await logAudit({ organizationId: inv.organizationId, userId: actor.id, userName: actor.name, action: "UPLOADED", entity: "INVOICE", entityId: inv.id, entityLabel: `${inv.internalNumber} (${inv.invoiceNumber})`, details: { file: name, path, ...(inv.filePath && { replaced: inv.filePath }) } });
  return NextResponse.json({ ok: true, fileName: name }, { status: 201 });
}
