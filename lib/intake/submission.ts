import { z } from "zod";
import { type Organization, type Prisma, RequisitionPriority, RequisitionStatus, type User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { centreOf, codeProblem, codesOf, fromText, workOut, type Codes } from "@/lib/account-codes";
import { chartsFor, codeColumns } from "@/lib/account-codes-server";
import { wake } from "@/lib/agents/events";
import { notifyCurrentApprovers } from "@/lib/approval-notify";
import { approvalRows, currentManager, statusAt } from "@/lib/approval-matrix";
import { logAudit } from "@/lib/audit";
import { needsSettling } from "@/lib/before-approval";
import { isPast, parseRequiredDate } from "@/lib/date-phrase";
import { startSupplierOnboarding } from "@/lib/intake/onboarding";
import { isPrivateKey, unanswered, type Answers } from "@/lib/intake/answers";
import { questionsFor } from "@/lib/intake/questions";
import { findSupplier, newSupplierProblem, refusal } from "@/lib/intake/supplier";
import { nameKey } from "@/lib/intake/supplier-match";
import { endFrom, inOrder, LINE_ORDER } from "@/lib/lines";
import { withNumber } from "@/lib/numbering";
import { FLAGGED, keptOn } from "@/lib/part-quotes";
import { planRequisition, startSourcing, type RequestPlan } from "@/lib/orchestrator";
import { moveOn, settleFirst } from "@/lib/request-ready";
import { routeApproved } from "@/lib/requisition-approval";
import { siteProblem } from "@/lib/supplier-sites";
import { settle, sitesOf } from "@/lib/supplier-sites-server";
import { registerNewVendor } from "@/lib/vendors";
import { outsideWorkspace } from "@/lib/workspace-refs";
import { tellWatchers } from "@/lib/watchers";

// How a finished request is checked and submitted, whoever filled it in. The form and the assistant both come through
// here, and the preview they show first runs the very same checks, so it can't promise something that then doesn't happen.

const text = (max: number) => z.string().trim().max(max).nullish().transform(v => v || undefined);
const id = z.string().max(64).nullish().transform(v => v || undefined);
const coding = z.record(z.string().max(40), z.string().max(200)).nullish().transform(v => v ?? undefined);
const lineSchema = z.object({
  description: z.string().trim().min(1, "Describe each item").max(500),
  itemType: z.enum(["GOODS", "SERVICES"]).default("GOODS"),
  // AMOUNT is one fixed price for the whole line: the quantity is always 1 and the unit price is the amount.
  pricingType: z.enum(["QUANTITY", "AMOUNT"]).default("QUANTITY"),
  unit: text(50),
  quantity: z.coerce.number().positive("Quantities must be more than zero").max(9_999_999).default(1),
  unitPrice: z.coerce.number().nonnegative("Prices can't be below zero").max(9_999_999_999).default(0),
  taxRate: z.coerce.number().min(0).max(1).default(0),
  /** Said outright: nobody is chosen for this one, and Procurement is to find someone. */ findSupplier: z.boolean().default(false),
  supplierId: id, siteId: id, newSupplier: z.object({ name: z.string().trim().min(2, "Give the new supplier's name").max(200), email: z.union([z.literal(""), z.email("The new supplier's email address isn't valid")]).nullish().transform(v => v?.toLowerCase() || null) }).nullish(),
  partNumber: text(100), category: text(200), commodity: text(200), glAccount: text(200), costCenter: text(200), contractReference: text(200), notes: text(2000),
  // For services: when the work runs, and what it includes.
  startDate: text(60), endDate: text(60), scope: text(4000),
  glCoaId: id, glCoding: coding,
}).transform(l => (l.pricingType === "AMOUNT" ? { ...l, quantity: 1 } : l));

export const requestSchema = z.object({
  title: z.string().trim().min(1, "Give the request a title").max(200),
  description: text(4000), category: z.string().trim().min(1, "Choose a category").max(200), commodity: text(200),
  priority: z.nativeEnum(RequisitionPriority).default("MEDIUM"),
  businessUnit: text(200), department: text(200), project: text(200), budget: z.coerce.number().nonnegative().optional(),
  costCenter: text(200), deliveryLocation: text(500), requiredDate: text(60),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"),
  businessJustification: text(4000), policyException: z.boolean().default(false), policyExceptionNote: text(1000),
  intakeSource: z.enum(["FORM", "CHATBOT"]).default("FORM"),
  chartOfAccountId: id, glCoding: coding,
  customFieldAnswers: z.record(z.string().max(100), z.union([z.string().max(4000), z.number(), z.boolean()])).nullish().transform(v => v ?? undefined),
  lineItems: z.array(lineSchema).min(1, "Add at least one item").max(200),
  /** The same for every item that has no supplier. */
  findSupplier: z.boolean().default(false),
  /** The draft this replaces, when someone finishes one in the form. */
  draftId: id,
});
export type RequestInput = z.infer<typeof requestSchema>;
type Profile = Pick<User, "id" | "name" | "role" | "managerId" | "department" | "businessUnit" | "costCenter">;
type Line = Omit<RequestInput["lineItems"][number], "startDate" | "endDate"> & { startDate?: Date; endDate?: Date; lineTotal: number; taxAmount: number };
export type NewSupplier = { name: string; email: string | null };
export type Prepared = {
  data: RequestInput; lines: Line[]; total: number; tax: number; unpriced: boolean; requiredDate: Date | null; answers: Answers | undefined;
  newSuppliers: NewSupplier[]; pending: { id: string; name: string; contactEmail: string | null; portalInvitedAt: Date | null }[];
  /** Where each supplier's order would go, for suppliers with more than one site. */
  sites: { supplier: string; site: string }[];
  /** New names that look a lot like someone already on file. */
  similar: { name: string; onFile: string[] }[];
  duplicate: { id: string; requisitionNumber: string } | null; plan: RequestPlan;
};
export type Refused = { error: string; status: number; code?: string };

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Settles the account code of the request and of every item from what was chosen, and takes the cost centre from it. */
async function withCodes(organizationId: string, data: RequestInput): Promise<{ data: RequestInput } | { error: string }> {
  const charts = await chartsFor(organizationId);
  if (charts.length === 0) return { data: { ...data, chartOfAccountId: undefined, glCoding: undefined, lineItems: data.lineItems.map(l => ({ ...l, glCoaId: undefined, glCoding: undefined })) } };
  const known = { ask: true, costCentre: data.costCenter, category: data.category, currency: data.currency };
  const all = workOut(charts, { ...known, chartId: data.chartOfAccountId, codes: data.glCoding });
  const lineItems: RequestInput["lineItems"] = [];
  let shared = false;
  for (const l of data.lineItems) {
    // An item only has a code of its own when someone gave it one. Otherwise it follows the request.
    const typed: Codes | null = codesOf(l) ?? (all.chart && fromText(all.chart, l.glAccount)), own = l.glCoaId || typed ? workOut(charts, { ...known, chartId: l.glCoaId ?? all.chart?.id, codes: l.glCoding ?? typed, costCentre: l.costCenter ?? known.costCentre }) : null;
    shared ||= !own;
    const wrong = own && codeProblem(charts, own);
    if (wrong) return { error: data.lineItems.length > 1 ? `${wrong}, for "${l.description}"` : wrong };
    const { glCoaId: _chart, glCoding: _codes, ...rest } = l, w = own ?? all;
    lineItems.push({ ...rest, ...(own && centreOf(own) && { costCenter: centreOf(own)! }), ...(codeColumns(w.chart?.id, w.codes) as { glCoaId?: string; glCoding?: Codes; glAccount?: string }) });
  }
  const wrong = shared && codeProblem(charts, all);
  if (wrong) return { error: wrong };
  const used = shared && Object.keys(all.codes).length > 0;
  return { data: { ...data, costCenter: centreOf(all) ?? data.costCenter, chartOfAccountId: used ? all.chart!.id : undefined, glCoding: used ? all.codes : undefined, lineItems } };
}

type Period = { startDate?: Date; endDate?: Date };
/** When a service runs. Goods have no such thing. */
function periodFor(l: RequestInput["lineItems"][number]): Period | { error: string } {
  if (l.itemType !== "SERVICES") return { startDate: undefined, endDate: undefined };
  const start = parseRequiredDate(l.startDate), end = parseRequiredDate(l.endDate) ?? endFrom(start, l.quantity, l.pricingType === "AMOUNT" ? null : l.unit);
  const unread = l.startDate && !start ? l.startDate : l.endDate && !end ? l.endDate : null;
  if (unread) return { error: `"${unread}", for "${l.description}", isn't a date we recognise. Try something like 15 March` };
  if (start && end && end < start) return { error: `"${l.description}" finishes before it starts. Check the dates` };
  if (end && isPast(end)) return { error: `The dates for "${l.description}" have already passed. Choose later ones` };
  return { startDate: start ?? undefined, endDate: end ?? undefined };
}

/** Checks a request and works out its route. Changes nothing. */
export async function prepareRequest(org: Organization, profile: Profile, data: RequestInput, opts: { /** An order already on file that this request is for, so budgets don't count it twice. */ excludeOrderId?: string } = {}): Promise<{ ok: true; request: Prepared } | ({ ok: false } & Refused)> {
  const no = (error: string, status = 422, code?: string) => ({ ok: false as const, error, status, ...(code && { code }) });
  const outside = await outsideWorkspace(org.id, { suppliers: data.lineItems.map(l => l.supplierId), charts: [data.chartOfAccountId, ...data.lineItems.map(l => l.glCoaId)] });
  if (outside) return no(outside);
  const coded = await withCodes(org.id, data);
  if ("error" in coded) return no(coded.error);
  data = coded.data;

  // Nobody leaves this out by accident: either someone is chosen, or Procurement is asked to find them.
  const missing = data.lineItems.find(l => !l.supplierId && !l.newSupplier && !l.findSupplier && !data.findSupplier);
  if (missing) return no(`Choose a supplier${data.lineItems.length > 1 ? ` for "${missing.description}"` : ""}, or ask Procurement to find one`, 422, "SUPPLIER");

  const requiredDate = parseRequiredDate(data.requiredDate);
  if (data.requiredDate && !requiredDate) return no(`"${data.requiredDate}" isn't a date we recognise. Try something like 15 March`);
  if (requiredDate && isPast(requiredDate)) return no("The date it's needed by has already passed. Choose a later one");

  const when = data.lineItems.map(periodFor), odd = when.find(w => "error" in w);
  if (odd && "error" in odd) return no(odd.error!);

  // A supplier typed by name: use the one on file if that's who they mean, otherwise keep them as new.
  const added = new Map<string, NewSupplier>(), found = new Map<string, string>(), similar: Prepared["similar"] = [];
  for (const l of data.lineItems) {
    if (l.supplierId || !l.newSupplier) continue;
    const key = nameKey(l.newSupplier.name), known = added.get(key);
    if (known) { known.email ??= l.newSupplier.email; continue; }
    if (found.has(key)) continue;
    const f = await findSupplier(org.id, l.newSupplier.name, l.newSupplier.email);
    if (f.kind === "refused") return no(refusal(f.supplier));
    // On file without an address: what was typed here completes their record when this is submitted.
    const completes = f.kind === "match" && f.supplier.status === "PENDING_APPROVAL" && !f.supplier.contactEmail && !!l.newSupplier.email;
    if (f.kind === "choose") similar.push({ name: l.newSupplier.name, onFile: f.suppliers.map(s => s.name) });
    if (f.kind === "match" && !completes) { found.set(key, f.supplier.id); continue; }
    const wrong = await newSupplierProblem(org.id, l.newSupplier.email);
    if (wrong) return no(wrong);
    added.set(key, { name: l.newSupplier.name, email: l.newSupplier.email });
  }
  const lines: Line[] = data.lineItems.map((l, i) => {
    const lineTotal = cents(l.quantity * l.unitPrice);
    const { startDate, endDate } = when[i] as Period;
    return { ...l, startDate, endDate, scope: l.itemType === "SERVICES" ? l.scope : undefined, supplierId: l.supplierId ?? (l.newSupplier ? found.get(nameKey(l.newSupplier.name)) : undefined), lineTotal, taxAmount: cents(lineTotal * l.taxRate) };
  });
  const supplierIds = [...new Set(lines.flatMap(l => (l.supplierId ? [l.supplierId] : [])))];
  const suppliers = supplierIds.length ? await prisma.supplier.findMany({ where: { id: { in: supplierIds }, organizationId: org.id }, select: { id: true, name: true, status: true, contactEmail: true, portalInvitedAt: true } }) : [];
  const barred = suppliers.find(s => s.status === "BLOCKED" || s.status === "INACTIVE");
  if (barred) return no(refusal(barred));

  // Which of their sites it goes to: the one chosen, or the likeliest for where it's being delivered.
  const places = await sitesOf(org.id, supplierIds), sites = new Map<string, Prepared["sites"][number]>();
  for (const l of lines) {
    const theirs = l.supplierId ? places.get(l.supplierId)?.sites : undefined, picked = l.siteId ? theirs?.find(s => s.id === l.siteId) : null, shut = l.siteId ? (picked ? siteProblem(picked) : theirs ? "That site doesn't belong to this supplier" : null) : null;
    if (shut) return no(shut);
    const site = settle(places, l.supplierId, l.siteId, data.deliveryLocation);
    l.siteId = site?.id;
    if (site) sites.set(site.id, { supplier: suppliers.find(s => s.id === l.supplierId)?.name ?? "", site: site.name });
  }

  const questions = await questionsFor(org.id, data.category);
  const answers = data.customFieldAnswers && Object.fromEntries(Object.entries(data.customFieldAnswers).filter(([k]) => !isPrivateKey(k)));
  const open = unanswered(questions, answers);
  if (open.length) return no(`Please answer: ${open.map(q => q.name).join(", ")}`, 422, "QUESTIONS");

  const tax = cents(lines.reduce((s, l) => s + l.taxAmount, 0)), total = cents(lines.reduce((s, l) => s + l.lineTotal, 0) + tax);
  if (total > 999_999_999_999) return no("That total is too large. Check the quantities and prices");
  const unpriced = lines.some(l => l.lineTotal <= 0);
  const [duplicate, plan] = await Promise.all([
    prisma.requisition.findFirst({ where: { organizationId: org.id, requestorId: profile.id, title: { equals: data.title, mode: "insensitive" }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) }, status: { notIn: ["DRAFT", "REJECTED", "CANCELLED"] } }, orderBy: { createdAt: "desc" }, select: { id: true, requisitionNumber: true } }),
    planRequisition({
      findSupplier: lines.some(l => !l.supplierId && !l.newSupplier), costCenters: lines.map(l => l.costCenter), kinds: [...new Set(lines.map(l => l.itemType))], priority: data.priority,
      services: lines.reduce((s, l) => s + (l.itemType === "SERVICES" ? l.lineTotal + l.taxAmount : 0), 0),
      booked: [{ chartId: data.chartOfAccountId, codes: data.glCoding }, ...lines.map(l => ({ chartId: l.glCoaId, codes: l.glCoding }))],
      organizationId: org.id, requestorId: profile.id, amount: total, currency: data.currency, category: data.category, unpriced,
      unsourced: lines.some(l => !l.supplierId && !l.newSupplier), exception: data.policyException, excludeOrderId: opts.excludeOrderId,
      department: data.department ?? profile.department ?? null, costCenter: data.costCenter ?? null,
      // Someone not on file yet counts as a supplier nobody has approved, so no rule can wave them through.
      supplierIds: [...supplierIds, ...[...added.keys()].map(k => `new:${k}`)],
    }),
  ]);
  if (plan.decision.blocked) return no(plan.decision.blocked, 422, plan.ruled ? "RULE_BLOCKED" : "BUDGET_BLOCKED");
  return { ok: true, request: { data, lines, total, tax, unpriced, requiredDate, answers, newSuppliers: [...added.values()], pending: suppliers.filter(s => s.status === "PENDING_APPROVAL"), duplicate, similar, sites: [...sites.values()], plan } };
}

/** Submits it: new suppliers go on file, approvers are told, and anything approved by rule carries straight on. */
export async function submitRequest(org: Organization, profile: Profile, r: Prepared, origin?: string, order?: { /** Noted beside the answers. */ keep: Record<string, true>; /** Ties the order to its request. If that fails, neither is saved. */ link: (tx: Prisma.TransactionClient, requisitionId: string, data: RequestInput) => Promise<void> }) {
  const { data: d, plan } = r, steps = plan.decision.steps;
  if (d.draftId && !(await prisma.requisition.findFirst({ where: { id: d.draftId, organizationId: org.id, requestorId: profile.id, status: "DRAFT" }, select: { id: true } }))) return { ok: false as const, status: 409, error: "This draft has already been submitted" };

  const ids = new Map<string, string>();
  for (const s of r.newSuppliers) {
    const v = await registerNewVendor({ organizationId: org.id, actor: profile, name: s.name, email: s.email, category: d.category, source: `asked for by ${profile.name} in a purchase request` });
    ids.set(nameKey(s.name), v.supplier.id);
  }

  const managerId = await currentManager(profile.managerId), kept: Record<string, unknown> = { ...keptOn(plan, r.lines.map(l => ({ lineTotal: l.lineTotal, taxAmount: l.taxAmount, chosen: !!(l.supplierId || l.newSupplier) }))), ...(plan.policyException && { [FLAGGED]: { own: d.policyException, said: d.policyExceptionNote ?? null } }), ...order?.keep };
  // Quotes and an approved supplier come first. Until then there are no approvals on it, so nobody can be asked too early.
  const rows = approvalRows(steps, managerId, profile.id), first = needsSettling({ requireSourcing: plan.decision.requireSourcing, newSuppliers: r.newSuppliers.length + r.pending.length });
  if (first) Object.assign(kept, await settleFirst({ organizationId: org.id, rows, choice: plan.choice, requester: profile }));
  const save = (db: Prisma.TransactionClient, requisitionNumber: string) => db.requisition.create({
    data: {
      organizationId: org.id, requisitionNumber, title: d.title, description: d.description, category: d.category, commodity: d.commodity, priority: d.priority,
      status: first ? "SUBMITTED" : statusAt(steps), intakeSource: d.intakeSource, requestorId: profile.id,
      businessUnit: d.businessUnit ?? profile.businessUnit, department: d.department ?? profile.department, project: d.project, budget: d.budget, costCenter: d.costCenter,
      deliveryLocation: d.deliveryLocation, requiredDate: r.requiredDate, currency: d.currency, totalAmount: r.total, taxAmount: r.tax, businessJustification: d.businessJustification,
      policyException: d.policyException || plan.policyException, policyExceptionNote: [d.policyExceptionNote, plan.policyExceptionNote].filter(Boolean).join(" ") || undefined,
      requireSourcing: plan.decision.requireSourcing, requireContract: plan.decision.requireContract, chartOfAccountId: d.chartOfAccountId, glCoding: d.glCoding, customFieldAnswers: (Object.keys(kept).length || r.answers ? { ...r.answers, ...kept } : undefined) as Prisma.InputJsonValue | undefined, submittedAt: new Date(),
      lineItems: { create: inOrder(r.lines).map(({ newSupplier, findSupplier: _find, ...l }) => ({ ...l, category: l.category ?? d.category, costCenter: l.costCenter ?? d.costCenter, supplierId: l.supplierId ?? (newSupplier ? ids.get(nameKey(newSupplier.name)) : undefined) })) },
      ...(!first && { approvalSteps: { create: rows } }),
      ...(plan.watchers.length && { watchers: { create: plan.watchers } }),
    },
    include: { lineItems: { orderBy: LINE_ORDER }, approvalSteps: true },
  });
  let requisition: Awaited<ReturnType<typeof save>>;
  try {
    requisition = await withNumber("REQUEST", org.id, n => (order ? prisma.$transaction(async tx => { const made = await save(tx, n); await order.link(tx, made.id, d); return made; }) : save(prisma, n)));
  } catch (e) {
    if (e instanceof Error && e.message === "ORDER_TAKEN") return { ok: false as const, status: 409, error: "This order was just changed by someone else. Reload the page and try again" };
    throw e;
  }
  await logAudit({ organizationId: org.id, userId: profile.id, userName: profile.name, action: "SUBMITTED", entity: "REQUISITION", entityId: requisition.id, entityLabel: requisition.requisitionNumber, details: { source: d.intakeSource, totalAmount: r.total, status: requisition.status, ...(r.newSuppliers.length && { newSuppliers: r.newSuppliers.map(s => s.name) }) } });
  if (d.draftId) {
    const replaced = await prisma.requisition.updateMany({ where: { id: d.draftId, organizationId: org.id, requestorId: profile.id, status: "DRAFT" }, data: { status: "CANCELLED", description: `Finished as ${requisition.requisitionNumber}.` } });
    // A quote or drawing added to the draft is still what approvers need to see.
    if (replaced.count) await prisma.attachment.updateMany({ where: { requisitionId: d.draftId }, data: { requisitionId: requisition.id } });
  }

  await afterSubmit({ requisitionId: requisition.id, number: requisition.requisitionNumber, organizationId: org.id, actor: profile, plan, first, origin });
  return { ok: true as const, requisition, first };
}

/** Everything that starts by itself once a request is in, whether it was written just now or had been waiting as a draft. */
export async function afterSubmit(o: { requisitionId: string; number: string; organizationId: string; actor: { id: string; name: string; role: string }; plan: RequestPlan; /** Something has to be settled before anyone approves it. */ first: boolean; origin?: string }) {
  const { requisitionId, organizationId, plan } = o;
  await startSupplierOnboarding({ requisitionId, organizationId, origin: o.origin }).catch(e => console.error("[submit] supplier onboarding not started:", e));
  if (plan.watchers.length) await tellWatchers(requisitionId, "submitted").catch(e => console.error("[submit] watchers not told:", e));
  if (o.first) {
    if (plan.decision.requireSourcing) await startSourcing({ requisitionId, organizationId }).catch(e => console.error("[submit] quotes not started:", e));
    // A supplier may have been approved while it was being submitted.
    await moveOn({ requisitionId, organizationId, origin: o.origin }).catch(e => console.error("[submit] not moved on:", e));
    return;
  }
  if (plan.decision.steps.length > 0) {
    wake(organizationId, "request-reviewer", { requisitionId });
    await notifyCurrentApprovers({ requisitionId, origin: o.origin }).catch(e => console.error("[submit] approver notification failed:", e));
    return;
  }
  // Approved outright: record that a rule decided it, not a person, and carry on.
  await logAudit({ organizationId, userName: "Policy engine", action: "APPROVED", entity: "REQUISITION", entityId: requisitionId, entityLabel: o.number, details: { auto: true, reason: plan.decision.notes[0] } });
  await routeApproved({ requisitionId, organizationId, actor: o.actor }).catch(e => console.error("[submit] routing failed:", e));
}
