import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "supplier-documents";
// Vercel refuses request bodies over 4.5 MB before they reach us, so a higher limit would only fail without a reason.
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set(["application/pdf", "image/jpeg", "image/jpg", "image/png"]);

// 10-year signed URL. The bucket is private (holds tax/bank documents), so reads
// need a signed URL rather than a public one; a proper refresh-on-view flow would
// be more correct for very-long-lived documents but is out of scope here — this
// pragmatic long expiry avoids needing a background refresh job.
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 365 * 10;

let bucketEnsured = false;

async function ensureBucket() {
  if (bucketEnsured) return;
  const admin = createAdminClient();
  const { data: existing } = await admin.storage.getBucket(BUCKET);
  if (!existing) {
    await admin.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_FILE_BYTES });
  }
  bucketEnsured = true;
}

export type FileValidation = { ok: boolean; error?: string };

export function validateFile(mimeType: string, size: number): FileValidation {
  if (!ALLOWED_MIME.has(mimeType)) return { ok: false, error: "Only PDF, JPG, and PNG files are accepted." };
  if (size > MAX_FILE_BYTES) return { ok: false, error: "That file is larger than 4 MB. Try a smaller scan or photo." };
  if (size === 0) return { ok: false, error: "File is empty." };
  return { ok: true };
}

export async function uploadSupplierDocument(opts: {
  organizationId: string; supplierId: string; fileName: string; mimeType: string; bytes: Uint8Array;
}): Promise<{ ok: true; url: string; path: string; size: number } | { ok: false; error: string }> {
  await ensureBucket();
  const admin = createAdminClient();
  const safeName = opts.fileName.replace(/[^a-zA-Z0-9.\-_]/g, "_");
  const path = `${opts.organizationId}/${opts.supplierId}/${Date.now()}-${safeName}`;

  const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, opts.bytes, {
    contentType: opts.mimeType, upsert: false,
  });
  if (uploadError) return { ok: false, error: uploadError.message };

  const { data: signed, error: signError } = await admin.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (signError || !signed) return { ok: false, error: signError?.message ?? "Could not create a signed URL for the uploaded file." };

  return { ok: true, url: signed.signedUrl, path, size: opts.bytes.byteLength };
}

/** What a file really is, from its first bytes. The name and type a browser sends can say anything. */
export function sniffFile(b: Uint8Array): { type: string; ext: string } | null {
  const starts = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { type: "application/pdf", ext: "pdf" };
  if (starts(0xff, 0xd8, 0xff)) return { type: "image/jpeg", ext: "jpg" };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { type: "image/png", ext: "png" };
  return null;
}

const invoiceFolder = (organizationId: string, invoiceId: string) => `${organizationId}/invoices/${invoiceId}/`;

export async function storeInvoiceFile(o: { organizationId: string; invoiceId: string; bytes: Uint8Array; type: string; ext: string }): Promise<string | null> {
  await ensureBucket();
  const path = `${invoiceFolder(o.organizationId, o.invoiceId)}${crypto.randomUUID()}.${o.ext}`;
  const { error } = await createAdminClient().storage.from(BUCKET).upload(path, o.bytes, { contentType: o.type, upsert: false });
  if (error) console.error("[invoice file] not stored:", error.message);
  return error ? null : path;
}

/** A short-lived link to an invoice's original, only if the path belongs to that invoice. */
export async function openInvoiceFile(inv: { id: string; organizationId: string; filePath: string | null }, seconds = 60): Promise<string | null> {
  if (!inv.filePath?.startsWith(invoiceFolder(inv.organizationId, inv.id)) || inv.filePath.includes("..")) return null;
  const { data } = await createAdminClient().storage.from(BUCKET).createSignedUrl(inv.filePath, seconds);
  return data?.signedUrl ?? null;
}

/** A one-minute link to a stored document. `folder` is where that supplier's files live, so a stored link can never lead anywhere else. */
export async function openSupplierDocument(fileUrl: string, folder: string): Promise<string | null> {
  const path = decodeURIComponent(fileUrl.split(`/${BUCKET}/`)[1]?.split("?")[0] ?? "");
  if (!path.startsWith(folder) || path.includes("..")) return null;
  const { data } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 60);
  return data?.signedUrl ?? null;
}

const requestFolder = (o: { organizationId: string; requestId: string }) => `${o.organizationId}/requests/${o.requestId}/`;

export async function storeRequestFile(o: { organizationId: string; requestId: string; bytes: Uint8Array; type: string; ext: string }): Promise<string | null> {
  await ensureBucket();
  const path = `${requestFolder(o)}${crypto.randomUUID()}.${o.ext}`;
  const { error } = await createAdminClient().storage.from(BUCKET).upload(path, o.bytes, { contentType: o.type, upsert: false });
  if (error) console.error("[request file] not stored:", error.message);
  return error ? null : path;
}

/** A one-minute link to a request's file, only if the path belongs to that request. */
export async function openRequestFile(path: string, o: { organizationId: string; requestId: string }): Promise<string | null> {
  if (!path.startsWith(requestFolder(o)) || path.includes("..")) return null;
  const { data } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 60);
  return data?.signedUrl ?? null;
}

export async function removeRequestFile(path: string, o: { organizationId: string; requestId: string }): Promise<void> {
  if (!path.startsWith(requestFolder(o)) || path.includes("..")) return;
  const { error } = await createAdminClient().storage.from(BUCKET).remove([path]);
  if (error) console.error("[request file] not removed:", error.message);
}
