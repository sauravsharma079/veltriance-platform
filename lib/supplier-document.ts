import { logAudit } from "@/lib/audit";
import { scanDocument } from "@/lib/document-scan";
import { prisma } from "@/lib/prisma";
import { uploadSupplierDocument, validateFile } from "@/lib/supabase/storage";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

const MAX_DOCS = 30;

/** A document the supplier sends through a private link. Only kinds we're asking for, never free-form. */
export async function receiveDocument(req: Request, sup: { id: string; organizationId: string; name: string }, allowed: Set<string>) {
  const no = (status: number, error: string) => ({ status, body: { error } });
  let form: FormData;
  try { form = await req.formData(); } catch { return no(400, "Expected a file upload"); }
  const file = form.get("file"), type = String(form.get("type") ?? "").trim();
  if (!(file instanceof File)) return no(400, "Choose a file to upload");
  if (!allowed.has(type)) return no(422, "That isn't a document type we're asking for");
  if ((await prisma.supplierDocument.count({ where: { supplierId: sup.id } })) >= MAX_DOCS) return no(422, "Too many documents on file already — please contact the buyer.");
  const v = validateFile(file.type, file.size);
  if (!v.ok) return no(422, v.error ?? "That file can't be used");
  const expiryRaw = String(form.get("expiryDate") ?? "").trim(), expiry = expiryRaw ? new Date(expiryRaw) : null;
  if (expiry && isNaN(expiry.getTime())) return no(422, "That expiry date isn't valid");

  const up = await uploadSupplierDocument({ organizationId: sup.organizationId, supplierId: sup.id, fileName: file.name, mimeType: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  if (up.ok === false) return no(502, "The upload failed — please try again.");
  const profile = await prisma.supplierOnboardingProfile.findUnique({ where: { supplierId: sup.id } }), scan = scanDocument({ docType: type, mimeType: file.type, fileSize: up.size, profile });
  const doc = await prisma.supplierDocument.create({ data: { supplierId: sup.id, type, name: file.name.slice(0, 150), fileUrl: up.url, fileSize: up.size, mimeType: file.type, status: "PENDING", expiryDate: expiry, validationNotes: scan as unknown as object } });
  await recomputeAndSaveSupplierRisk(sup.id);
  await logAudit({ organizationId: sup.organizationId, userName: `${sup.name} (vendor)`, action: "UPLOADED", entity: "SUPPLIER", entityId: sup.id, entityLabel: sup.name, details: { type, portal: true } });
  return { status: 201, body: { document: { id: doc.id, type: doc.type, status: doc.status }, scan } };
}
