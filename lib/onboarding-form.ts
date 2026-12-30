import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checklistFor, DECLARATIONS, OPTIONAL_DOC_TYPES, saveOnboardingProfile } from "@/lib/onboarding";
import { DOC_TYPE_LABELS, requirementsFor, SUPPORTED_COUNTRIES } from "@/lib/onboarding-requirements";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";

// The onboarding form, filled in by the supplier through their link or by Procurement for them. Both see and save exactly the same things.

const PROFILE_KEYS = ["legalName", "businessType", "panNumber", "gstNumber", "msmeNumber", "taxIdType", "taxIdValue", "beneficiaryName", "bankName", "accountNumber", "ifscCode", "routingNumber", "bsb", "iban", "swiftCode", "accountType", "regAddressLine1", "regCity", "regState", "regPostal", "womenOwned", "minorityOwned", "smallBusiness"] as const;

export async function onboardingForm(supplierId: string, organization: string) {
  const data = await checklistFor(supplierId);
  if (!data) return null;
  const { supplier, profile, documents, questions, checklist } = data;
  const reqs = requirementsFor(supplier.country);
  const answers = (supplier.customFieldAnswers ?? {}) as Record<string, unknown>;
  const decl = (profile?.riskDeclarations ?? {}) as Record<string, unknown>;
  // The link outlives onboarding (it then just says where things stand), so once it's closed, tax and bank details stay out of it.
  const open = supplier.status === "PENDING_APPROVAL";
  const p = (open ? profile ?? {} : {}) as Record<string, unknown>;
  return {
    organization,
    supplier: { name: supplier.name, country: supplier.country ?? "Other", status: supplier.status as string, canEdit: open, submittedAt: supplier.portalSubmittedAt },
    countries: SUPPORTED_COUNTRIES,
    requirements: {
      taxFields: reqs.taxFields, bankFields: reqs.bankFields,
      docs: [...reqs.requiredDocs.map(t => ({ type: t, label: DOC_TYPE_LABELS[t] ?? t, required: true })), ...OPTIONAL_DOC_TYPES.filter(t => !reqs.requiredDocs.includes(t)).map(t => ({ type: t as string, label: DOC_TYPE_LABELS[t] ?? t, required: false }))],
    },
    profile: Object.fromEntries(PROFILE_KEYS.map(k => [k, p[k] ?? (k === "womenOwned" || k === "minorityOwned" || k === "smallBusiness" ? false : "")])) as Record<string, string | boolean>,
    documents: documents.map(d => ({ id: d.id, type: d.type, label: DOC_TYPE_LABELS[d.type] ?? d.type, name: d.name, status: d.status as string, rejectedNote: d.rejectedNote, uploadedAt: d.createdAt, expiryDate: d.expiryDate })),
    declarations: { defs: DECLARATIONS.map(d => ({ key: d.key as string, label: d.label as string })), values: Object.fromEntries(DECLARATIONS.map(d => [d.key, typeof decl[d.key] === "boolean" ? decl[d.key] : null])) as Record<string, boolean | null> },
    questions: questions.map(q => ({ fieldKey: q.fieldKey, name: q.name, fieldType: q.fieldType as string, required: q.required, options: q.options, helpText: q.helpText, value: open ? String(answers[q.fieldKey] ?? "") : "" })),
    checklist,
  };
}
export type OnboardingFormData = NonNullable<Awaited<ReturnType<typeof onboardingForm>>>;

export const formSaves = [
  z.object({ action: z.literal("save_details"), country: z.string().optional(), fields: z.record(z.string(), z.union([z.string(), z.boolean()])) }),
  z.object({ action: z.literal("save_declarations"), values: z.record(z.string(), z.boolean()) }),
  z.object({ action: z.literal("save_answers"), answers: z.record(z.string(), z.string().max(2000)) }),
] as const;
export const formSave = z.discriminatedUnion("action", formSaves);

/** Saves one section. `changed` is what to write in the history; it never contains the details themselves. */
export async function saveFormSection(supplierId: string, d: z.infer<typeof formSave>): Promise<{ ok: true; changed: string } | { ok: false; status: number; error: string }> {
  if (d.action === "save_details") {
    const before = await prisma.supplierOnboardingProfile.findUnique({ where: { supplierId } }) as Record<string, unknown> | null;
    const fields = Object.fromEntries(PROFILE_KEYS.filter(k => k in d.fields).map(k => [k, d.fields[k]]));
    const saved = await saveOnboardingProfile(supplierId, { ...fields, ...(d.country && { country: d.country }) });
    if (saved.ok === false) return { ok: false, status: saved.status, error: saved.validation ? Object.values(saved.validation).filter(v => !v.valid).map(v => v.message).join(" ") || saved.error : saved.error };
    const after = saved.profile as unknown as Record<string, unknown>, moved = (["beneficiaryName", "bankName", "accountNumber", "ifscCode", "routingNumber", "bsb", "iban", "swiftCode"] as const).some(k => (before?.[k] ?? "") !== (after[k] ?? ""));
    return { ok: true, changed: moved ? "company and bank details" : "company details" };
  }
  if (d.action === "save_declarations") {
    const values = Object.fromEntries(DECLARATIONS.map(x => [x.key, d.values[x.key]]).filter(([, v]) => typeof v === "boolean"));
    const existing = await prisma.supplierOnboardingProfile.findUnique({ where: { supplierId }, select: { riskDeclarations: true } });
    const riskDeclarations = { ...((existing?.riskDeclarations ?? {}) as object), ...values };
    await prisma.supplierOnboardingProfile.upsert({ where: { supplierId }, create: { supplierId, riskDeclarations }, update: { riskDeclarations, updatedAt: new Date() } });
    await recomputeAndSaveSupplierRisk(supplierId);
    return { ok: true, changed: "risk declarations" };
  }
  const data = await checklistFor(supplierId), allowed = new Set((data?.questions ?? []).map(q => q.fieldKey));
  const merged = { ...((data?.supplier.customFieldAnswers ?? {}) as object), ...Object.fromEntries(Object.entries(d.answers).filter(([k]) => allowed.has(k))) };
  await prisma.supplier.update({ where: { id: supplierId }, data: { customFieldAnswers: merged as Prisma.InputJsonValue } });
  return { ok: true, changed: "answers to our questions" };
}
