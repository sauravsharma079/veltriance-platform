import type { Prisma, Supplier } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { supplierSideProblem } from "@/lib/contract-invites";
import { sendEmail } from "@/lib/email";
import { tellErp } from "@/lib/erp/keep";
import { workspaceCurrency } from "@/lib/intake/assist";
import { nameKey } from "@/lib/intake/supplier-match";
import { releaseHeldOrders } from "@/lib/intake/release";
import { rematchInvoicesForSupplier } from "@/lib/invoicing";
import { hasModule } from "@/lib/licensing";
import { BANK_FIELDS, checklistFor } from "@/lib/onboarding";
import { tellOldAddress } from "@/lib/supplier-approval";
import { prisma } from "@/lib/prisma";
import { recomputeAndSaveSupplierRisk } from "@/lib/supplier-risk";
import { editSchema, text } from "@/lib/supplier-fields";
import { approveProblem } from "@/lib/site-bank";
import { approveAccounts, Refused } from "@/lib/site-bank-server";
import { contactChange, moveProblem, secondPersonProblem, type SupplierMove } from "@/lib/supplier-rules";
import { withNumber } from "@/lib/numbering";
import { problem } from "@/lib/errors";

// The only ways a supplier is created, edited or given a new status. The app and the public API both come through here.

type Actor = { id?: string; name: string };
type Result<T> = { ok: true; supplier: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

/** Never sent to a browser or listed: credentials, bank details and internal working. */
export const PRIVATE_FIELDS = { bankName: true, bankAccountNumber: true, bankRoutingNumber: true, bankChangedById: true, bankChangedByName: true, bankChangedAt: true, contactChangedById: true, contactChangedByName: true, contactChangedAt: true, contactChangedFrom: true, portalTokenHash: true, customFieldAnswers: true, riskBreakdown: true, onboardingRecommendation: true } satisfies Prisma.SupplierOmit;

export { editSchema };
const BANK = ["bankName", "bankAccountNumber", "bankRoutingNumber"] as const;

export async function editSupplier(opts: { organizationId: string; actor: Actor; supplier: Supplier; body: unknown; mayEditBank: boolean }): Promise<Result<Omit<Supplier, keyof typeof PRIVATE_FIELDS>>> {
  const { supplier } = opts;
  const parsed = editSchema.safeParse(opts.body);
  if (!parsed.success) return fail(422, problem(parsed.error));
  const d = parsed.data;
  if (!opts.mayEditBank && BANK.some(k => d[k] !== undefined)) return fail(403, "Only Procurement or an Admin can change bank details");
  if (d.assignedUserId && !(await prisma.user.findFirst({ where: { id: d.assignedUserId, organizationId: opts.organizationId }, select: { id: true } }))) return fail(422, "That person isn't in this workspace");
  const changed = (Object.keys(d) as (keyof typeof d)[]).filter(k => d[k] !== undefined && (k === "tags" ? d.tags!.join("\n") !== supplier.tags.join("\n") : d[k] !== supplier[k]));
  const bank = BANK.some(k => changed.includes(k));
  if (bank && !opts.actor.id) return fail(403, "Only a person in Procurement or an Admin can change bank details");
  if (bank && supplier.status !== "PENDING_APPROVAL") return fail(422, "Bank details can only be changed while a supplier is in review, so that a second person approves them. Send this supplier back to review first");
  const moved = changed.includes("contactEmail") && (d.contactEmail ?? "") !== (supplier.contactEmail ?? "").toLowerCase();
  const wrong = moved && d.contactEmail ? await supplierSideProblem(opts.organizationId, [d.contactEmail]) : null;
  if (wrong) return fail(422, wrong);
  const data: Prisma.SupplierUncheckedUpdateInput = {
    ...Object.fromEntries(changed.map(k => [k, d[k]])),
    // The onboarding link belongs to the old mailbox, so it stops working, and the new one hasn't been invited yet.
    ...(moved && { portalTokenHash: null, ...(supplier.status === "PENDING_APPROVAL" && !supplier.portalSubmittedAt && { portalInvitedAt: null, onboardingReminders: 0, lastOnboardingReminderAt: null }) }),
  };
  if (bank) Object.assign(data, { bankChangedById: opts.actor.id, bankChangedByName: opts.actor.name, bankChangedAt: new Date() });
  const contact = moved ? contactChange(supplier, opts.actor, d.contactEmail ?? null) : null, untrusted = !!contact?.untrusted && !bank;
  if (contact) Object.assign(data, contact.stamp, untrusted && { bankChangedById: null, bankChangedByName: null, bankChangedAt: new Date(), portalSubmittedAt: null });
  // Neither can slip in after someone has just approved the supplier, or on top of a change they haven't seen.
  const updated = await prisma.$transaction(async tx => {
    const u = await tx.supplier.update({ where: { id: supplier.id, ...(bank && { status: "PENDING_APPROVAL" as const }), ...(moved && { status: supplier.status, contactEmail: supplier.contactEmail, contactChangedAt: supplier.contactChangedAt, bankChangedAt: supplier.bankChangedAt }) }, data, omit: PRIVATE_FIELDS });
    if (untrusted) await tx.supplierOnboardingProfile.updateMany({ where: { supplierId: supplier.id }, data: Object.fromEntries(BANK_FIELDS.map(k => [k, null])) });
    // So do accounts for their sites that came in the same way.
    if (contact?.since) await tx.siteBankAccount.updateMany({ where: { supplierId: supplier.id, status: "WAITING", enteredById: null, createdAt: { gte: contact.since } }, data: { status: "WITHDRAWN", decidedAt: new Date(), reason: "It came through an address that was replaced" } });
    return u;
  }).catch(e => { if ((bank || moved) && (e as { code?: string }).code === "P2025") return null; throw e; });
  if (!updated) return fail(409, "This supplier was updated by someone else just now. Reload the page and try again.");
  if (changed.length === 0) return { ok: true, supplier: updated };
  tellErp(supplier.id);
  // Where orders and sign-in links go is worth seeing exactly. Bank numbers are named but never copied into the log.
  const from = Object.fromEntries((["name", "contactEmail", "cxmlEndpoint", "poTransmissionMethod"] as const).filter(k => changed.includes(k)).map(k => [k, { from: supplier[k], to: d[k] }]));
  await logAudit({ organizationId: opts.organizationId, userId: opts.actor.id, userName: opts.actor.name, action: "UPDATED", entity: "SUPPLIER", entityId: supplier.id, entityLabel: updated.name, details: { fields: [...changed, ...(untrusted ? ["bank details removed, because they came through the previous address"] : [])], ...from } });
  // The real supplier hears about it at the address we had, in case this wasn't their idea.
  if (moved && supplier.contactEmail) await tellOldAddress({ organizationId: opts.organizationId, supplier: { name: updated.name, contactName: supplier.contactName }, to: supplier.contactEmail, changedBy: opts.actor.id }).catch(e => console.error("[supplier] old address not told:", e));
  if (untrusted || (["businessCritical", "country", "taxId", ...BANK] as const).some(k => changed.includes(k))) await recomputeAndSaveSupplierRisk(supplier.id).catch(e => console.error("[supplier] risk not refreshed:", e));
  return { ok: true, supplier: updated };
}

const createSchema = editSchema.pick({ contactName: true, contactPhone: true, category: true, city: true, country: true, website: true, paymentTerms: true, tier: true, groupName: true, costCenter: true, tags: true, taxId: true, currency: true, contactEmail: true })
  .extend({ name: z.string({ error: "A supplier needs a name" }).trim().min(1, "A supplier needs a name").max(200), businessJustification: text(2000) });

/** Adds a supplier who still has to be onboarded and approved. Refuses one that's already on file. */
export async function createSupplier(opts: { organizationId: string; actor: Actor; body: unknown }): Promise<Result<Omit<Supplier, keyof typeof PRIVATE_FIELDS>>> {
  const parsed = createSchema.safeParse(opts.body);
  if (!parsed.success) return fail(422, problem(parsed.error));
  const d = parsed.data, { organizationId, actor } = opts;
  const wrong = d.contactEmail ? await supplierSideProblem(organizationId, [d.contactEmail]) : null;
  if (wrong) return fail(422, wrong);
  // "Acme Ltd" and "ACME Pvt. Ltd." are one company, and so are two names with the same address or tax number.
  const onFile = await prisma.supplier.findMany({ where: { organizationId }, select: { name: true, code: true, taxId: true, contactEmail: true }, take: 5000 });
  const same = onFile.find(s => nameKey(s.name) === nameKey(d.name) || (d.taxId && s.taxId === d.taxId) || (d.contactEmail && s.contactEmail?.toLowerCase() === d.contactEmail));
  if (same) return fail(409, `${same.name}${same.code ? ` (${same.code})` : ""} is already on file`);
  const currency = d.currency ?? await workspaceCurrency(organizationId);
  const supplier = await withNumber("SUPPLIER", organizationId, code => prisma.supplier.create({ data: { ...d, organizationId, code, status: "PENDING_APPROVAL", onboardingStage: "REGISTRATION", currency, requestedById: actor.id ?? null }, omit: PRIVATE_FIELDS }));
  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: "CREATED", entity: "SUPPLIER", entityId: supplier.id, entityLabel: supplier.name });
  return { ok: true, supplier };
}

const TOLD: Partial<Record<SupplierMove, string>> = { ACTIVE: "approved", INACTIVE: "not approved", BLOCKED: "blocked" };

/** Approves, blocks, retires or reopens a supplier. The rules are in moveProblem; nothing else may set a status by hand. */
export async function moveSupplier(opts: { organizationId: string; actor: Actor; supplierId: string; to: SupplierMove; reason?: string }): Promise<Result<{ id: string; name: string; status: string }>> {
  const { organizationId, actor, supplierId, to } = opts, reason = (opts.reason ?? "").trim();
  const s = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId }, include: { organization: true, requestedBy: { select: { id: true, name: true, email: true } } } });
  if (!s) return fail(404, "Not found");
  // A workspace without the onboarding module has no checklist to finish; approving is simply Procurement's decision.
  const missing = to === "ACTIVE" && s.status === "PENDING_APPROVAL" && hasModule(s.organization, "SUPPLIER_RISK") ? (await checklistFor(s.id))?.checklist.missing.length ?? 0 : 0;
  const no = moveProblem(s, to, { reason, missing });
  if (no) return fail(422, no);
  const own = to === "ACTIVE" && s.status === "PENDING_APPROVAL" ? secondPersonProblem(s, actor.id) : null;
  if (own) return fail(403, own);
  // Approving a supplier approves the accounts given for its sites with it.
  const accounts = to === "ACTIVE" && s.status === "PENDING_APPROVAL" ? await prisma.siteBankAccount.findMany({ where: { supplierId: s.id, status: "WAITING" }, select: { id: true, siteId: true, enteredById: true, enteredByName: true, createdAt: true, site: { select: { name: true } } } }) : [];
  for (const a of accounts) {
    const wrong = actor.id ? approveProblem(a, s, actor.id) : a.enteredById ? `${a.enteredByName ?? "A colleague"} entered the account for ${a.site.name}, so someone else has to approve it in the app` : null;
    if (wrong) return fail(403, actor.id && a.enteredById === actor.id ? `You entered the account for ${a.site.name}, so someone else in Procurement or an Admin has to approve them` : wrong);
  }

  const data: Prisma.SupplierUncheckedUpdateManyInput =
    to === "ACTIVE" ? { status: to, onboardingStage: "ACTIVE", approvedAt: s.status === "PENDING_APPROVAL" ? new Date() : s.approvedAt, ...(s.status === "PENDING_APPROVAL" && { bankChangedById: null, bankChangedByName: null, contactChangedById: null, contactChangedByName: null, contactChangedAt: null, contactChangedFrom: null }) }
    // Reopened: they submit again, and earlier advice no longer counts.
    : to === "PENDING_APPROVAL" ? { status: to, onboardingStage: "VALIDATION", approvedAt: null, portalSubmittedAt: null }
    // Remember that a retired supplier had been approved, so they can simply be used again.
    : to === "INACTIVE" ? { status: to, ...(s.status === "ACTIVE" && { onboardingStage: "ACTIVE" as const }) } : { status: to };
  const claimed = await prisma.$transaction(async tx => { const c = await tx.supplier.updateMany({ where: { id: s.id, status: s.status, sanctionsConfirmed: s.sanctionsConfirmed, ...(to === "ACTIVE" && { bankChangedAt: s.bankChangedAt, contactEmail: s.contactEmail, contactChangedAt: s.contactChangedAt }) }, data }); if (c.count) await approveAccounts(tx, accounts, actor); return c; }).catch(e => { if (e instanceof Refused) return { count: 0 }; throw e; });
  if (claimed.count === 0) return fail(409, "This supplier was updated by someone else just now. Reload the page and try again.");

  await logAudit({ organizationId, userId: actor.id, userName: actor.name, action: to === "ACTIVE" ? "APPROVED" : to === "PENDING_APPROVAL" ? "UPDATED" : s.status === "PENDING_APPROVAL" ? "REJECTED" : "CANCELLED", entity: "SUPPLIER", entityId: s.id, entityLabel: s.name, details: { from: s.status, to, ...(reason && { reason }), ...(to === "ACTIVE" && s.bankChangedById && { bankDetailsEnteredBy: s.bankChangedByName }), ...(accounts.length && { siteAccounts: accounts.map(a => a.site.name) }), ...(to === "ACTIVE" && s.status === "PENDING_APPROVAL" && s.contactChangedAt && { contactEmailChangedBy: s.contactChangedByName }) } });
  tellErp(s.id);
  // Their unpaid invoices are held or released to match.
  await rematchInvoicesForSupplier(s.id).catch(e => console.error("[supplier] invoices not re-checked:", e));
  // Whatever was only waiting for them to be approved goes ahead now.
  if (to === "ACTIVE" && s.status === "PENDING_APPROVAL") await releaseHeldOrders({ organizationId, supplierId: s.id, actor }).catch(e => console.error("[supplier] held orders not released:", e));
  // Requests that waited for this decision go to their approvers, or back to whoever chose them. Loaded late: that also starts sourcing.
  const decided = s.status === "PENDING_APPROVAL" || to === "BLOCKED" || to === "INACTIVE" ? await import("@/lib/request-ready").then(m => m.supplierDecided({ organizationId, supplierId: s.id, reason })).catch(e => { console.error("[supplier] waiting requests not moved on:", e); return null; }) : null;
  const asker = s.requestedBy;
  if (asker && !decided?.told.includes(asker.id) && asker.id !== actor.id && s.status === "PENDING_APPROVAL" && TOLD[to]) await sendEmail({ to: asker.email, subject: `${s.name} was ${TOLD[to]}`, text: `Hello ${asker.name},\n\n${to === "ACTIVE" ? `${s.name}, the supplier you asked for, has been approved and can be ordered from.` : `${s.name}, the supplier you asked for, was ${TOLD[to]}.\n\nReason: ${reason}`}\n\n${s.organization.name}` }).catch(() => {});
  return { ok: true, supplier: { id: s.id, name: s.name, status: to } };
}
