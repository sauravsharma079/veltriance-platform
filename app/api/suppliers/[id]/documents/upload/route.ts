import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supplierAccess } from "@/lib/supplier-access";
import { validateFile, uploadSupplierDocument } from "@/lib/supabase/storage";
import { logAudit } from "@/lib/audit";
import { DOC_TYPE_LABELS } from "@/lib/onboarding-requirements";
import { scanDocument } from "@/lib/document-scan";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";


export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const ctx = await supplierAccess(id, "work");
  if ("error" in ctx) return ctx.error;

  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "Expected multipart/form-data" }, { status: 400 }); }

  const file = form.get("file");
  const docType = String(form.get("type") ?? "").trim();
  const expiryDateRaw = form.get("expiryDate");

  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload" }, { status: 400 });
  if (!DOC_TYPE_LABELS[docType]) return NextResponse.json({ error: "Choose what kind of document this is" }, { status: 422 });
  const expiry = expiryDateRaw ? new Date(String(expiryDateRaw)) : null;
  if (expiry && isNaN(expiry.getTime())) return NextResponse.json({ error: "That expiry date isn't valid" }, { status: 422 });

  const fileValidation = validateFile(file.type, file.size);
  if (!fileValidation.ok) return NextResponse.json({ error: fileValidation.error }, { status: 422 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const uploadResult = await uploadSupplierDocument({
    organizationId: ctx.org.id, supplierId: id, fileName: file.name, mimeType: file.type, bytes,
  });
  if (uploadResult.ok === false) return NextResponse.json({ error: uploadResult.error }, { status: 502 });

  const profile = await prisma.supplierOnboardingProfile.findUnique({ where: { supplierId: id } });
  const scan = scanDocument({ docType, mimeType: file.type, fileSize: uploadResult.size, profile });

  const doc = await prisma.supplierDocument.create({
    data: {
      supplierId: id, type: docType, name: form.get("name") ? String(form.get("name")) : file.name,
      fileUrl: uploadResult.url, fileSize: uploadResult.size, mimeType: file.type,
      status: "PENDING",
      expiryDate: expiry,
      validationNotes: scan as unknown as object,
    },
  });

  const [riskBreakdown] = await Promise.all([recomputeAndSaveSupplierRisk(id), logAudit({ organizationId: ctx.org.id, userId: ctx.profile.id, userName: ctx.profile.name, action: "CREATED", entity: "SUPPLIER", entityId: id, entityLabel: `${doc.name} for ${ctx.supplier.name}`, details: { document: doc.id, type: docType } })]);
  return NextResponse.json({ document: { id: doc.id, type: doc.type, status: doc.status }, scan, riskBreakdown }, { status: 201 });
}
