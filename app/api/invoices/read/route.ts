import { NextRequest, NextResponse } from "next/server";
import { fileReader, LlmError, llmReadFile } from "@/lib/agents/llm";
import { logAudit } from "@/lib/audit";
import { invoiceAccess } from "@/lib/invoice-access";
import { readPrompt, readSchema, READ_SYSTEM, toForm } from "@/lib/invoice-read";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { sniffFile, validateFile } from "@/lib/supabase/storage";
import { errorDetail } from "@/lib/errors";

export const maxDuration = 60;

/** Reads a supplier's invoice with AI and returns figures for the entry form. Nothing is saved: a person checks them first. */
export async function POST(req: NextRequest) {
  const a = await invoiceAccess();
  if ("error" in a) return a.error;
  const no = (status: number, error: string) => NextResponse.json({ error }, { status });
  // Sends a customer's document to an outside company, so it needs their Admin's yes.
  if (!a.org.invoiceAiRead) return no(403, "Reading invoices with AI is switched off for this workspace");
  const reader = fileReader();
  if (!reader) return no(503, "Reading invoices with AI isn't set up. Type the figures in instead");

  const form = await req.formData().catch(() => null), file = form?.get("file");
  if (!(file instanceof File)) return no(422, "Choose a file first");
  const bytes = new Uint8Array(await file.arrayBuffer()), kind = sniffFile(bytes), size = validateFile(kind?.type ?? "", bytes.byteLength);
  if (!kind || !size.ok) return no(422, bytes.byteLength === 0 ? "That file is empty" : size.error ?? "Only PDF, JPG and PNG files are accepted");
  const po = await prisma.purchaseOrder.findFirst({ where: { id: String(form!.get("purchaseOrderId") ?? ""), organizationId: a.org.id }, select: { id: true, poNumber: true, currency: true, supplier: { select: { name: true } }, lineItems: { orderBy: { createdAt: "asc" }, select: { id: true, description: true } } } });
  if (!po) return no(404, "That order wasn't found");
  // Every workspace shares one AI allowance, so no single one may use it up.
  if (!rateLimit(`invoice-read:${a.org.id}`, 30, 60 * 60_000).ok) return no(429, "This workspace has had a lot of invoices read in the last hour. Type this one in, or try again later");

  await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "AI_READ", entity: "PURCHASE_ORDER", entityId: po.id, entityLabel: po.poNumber, details: { file: file.name.slice(-150), sentTo: reader.label } });
  const order = { poNumber: po.poNumber, supplierName: po.supplier?.name ?? null, currency: po.currency, lines: po.lineItems };
  try {
    const r = toForm(await llmReadFile({ system: READ_SYSTEM, prompt: readPrompt(order), file: { type: kind.type, bytes }, schema: readSchema }), order);
    return r.ok === false ? no(422, r.error) : NextResponse.json(r);
  } catch (e) {
    console.error("[invoice read]", errorDetail(e));
    return e instanceof LlmError && e.status === 429 ? no(429, "The AI is at its usage limit right now. Type the figures in, or try again later") : no(502, "The AI couldn't read this file. Type the figures in instead");
  }
}
