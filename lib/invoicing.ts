import { tellChannel } from "@/lib/integrations/chat";
import { tellOthers } from "@/lib/integrations/deliver";
import { Prisma } from "@prisma/client";
import type { Invoice } from "@prisma/client";
import { payBook, sameAccount } from "@/lib/payee";
import { holdText } from "@/lib/site-bank";
import { greeting } from "@/lib/supplier-sites";
import { prisma } from "@/lib/prisma";
import { wake } from "@/lib/agents/events";
import { codesOf, withCodes } from "@/lib/account-codes";
import { chartsFor, copyCode } from "@/lib/account-codes-server";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { money } from "@/lib/format";
import { nextNumber } from "@/lib/numbering";
import { dueFromTerms } from "@/lib/invoice-rules";
import { threeWayMatch, type MatchResult } from "@/lib/invoice-match";

export type Result = { status: number; json: unknown };
const num = (d: { toString(): string } | number | null | undefined) => (d == null ? 0 : Number(d.toString()));
const LIVE = ["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED", "PAID"] as const; // everything except REJECTED

/** For each PO line: ordered, accepted-received, already invoiced, and what can still be invoiced. */
export async function invoiceableSummary(purchaseOrderId: string, excludeInvoiceId?: string) {
  const [po, billed] = await Promise.all([
    prisma.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, include: { lineItems: { orderBy: { createdAt: "asc" } } } }),
    prisma.invoiceLine.groupBy({ by: ["poLineId"], where: { poLineId: { not: null }, invoice: { purchaseOrderId, status: { in: [...LIVE] }, ...(excludeInvoiceId && { id: { not: excludeInvoiceId } }) } }, _sum: { quantity: true } }),
  ]);
  if (!po) return null;
  const billedBy = new Map(billed.map(b => [b.poLineId!, num(b._sum.quantity)]));
  return {
    po,
    lines: po.lineItems.map(l => {
      const received = num(l.receivedQty), invoiced = billedBy.get(l.id) ?? 0;
      return { id: l.id, description: l.description, partNumber: l.partNumber, unit: l.unit, itemType: l.itemType, pricingType: l.pricingType, startDate: l.startDate, endDate: l.endDate, scope: l.scope, ordered: num(l.quantity), unitPrice: num(l.unitPrice), received, invoiced, invoiceable: Math.max(0, Math.round((received - invoiced) * 100) / 100) };
    }),
  };
}

/** Runs the three-way match and stores the result. A clean match is approved automatically if the org allows it, unless something in it needs a person. */
export async function matchInvoice(invoiceId: string, { mayApprove = true } = {}): Promise<{ invoice: Invoice; result: MatchResult; autoApproved: boolean } | null> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { lines: true, supplier: { select: { status: true, name: true } }, organization: { select: { matchPriceTolerancePct: true, matchQtyTolerancePct: true, invoiceAutoApprove: true } } } });
  if (!inv) return null;
  const others = { purchaseOrderId: inv.purchaseOrderId ?? "", status: { in: [...LIVE] }, id: { not: inv.id } };
  const book = await payBook(inv.supplierId);
  const [summary, taxed, similar] = inv.purchaseOrderId ? await Promise.all([
    invoiceableSummary(inv.purchaseOrderId, inv.id),
    prisma.invoice.aggregate({ where: others, _sum: { taxAmount: true } }),
    prisma.invoice.findMany({ where: { ...others, organizationId: inv.organizationId, supplierId: inv.supplierId, totalAmount: inv.totalAmount, invoiceNumber: { not: inv.invoiceNumber } }, select: { invoiceNumber: true } }),
  ]) : [null, null, []];

  // Which site it's from decides where it's paid. A bill that would go to another account than usual for its order is worth a look.
  const from = book.from(inv.siteId, summary?.po.siteId), usual = book.from(null, summary?.po.siteId), to = book.to(from?.id);
  const payTo = { hold: to.kind === "hold" ? holdText(to) : null, unusual: from && usual && from.id !== usual.id && !sameAccount(to, book.to(usual.id)) ? `It's from ${from.name}, but bills for this order would normally come from ${usual.name}, which is paid into a different account. Check that it's right before paying.` : null };

  const result = threeWayMatch({
    payTo,
    invoice: { supplierId: inv.supplierId, currency: inv.currency, invoiceDate: inv.invoiceDate, subtotal: num(inv.subtotal), taxAmount: num(inv.taxAmount), totalAmount: num(inv.totalAmount), lines: inv.lines.map(l => ({ poLineId: l.poLineId, description: l.description, quantity: num(l.quantity), unitPrice: num(l.unitPrice), lineTotal: num(l.lineTotal) })) },
    po: summary ? { supplierId: summary.po.supplierId, currency: summary.po.currency, status: summary.po.status, subtotal: num(summary.po.subtotal), taxAmount: num(summary.po.taxAmount), lines: summary.lines.map(l => ({ id: l.id, description: l.description, quantity: l.ordered, unitPrice: l.unitPrice, receivedQty: l.received, service: l.itemType === "SERVICES" })) } : null,
    invoicedElsewhere: Object.fromEntries((summary?.lines ?? []).map(l => [l.id, l.invoiced])),
    taxElsewhere: num(taxed?._sum.taxAmount), similarInvoices: similar, supplierStatus: inv.supplier.status,
    tolerances: { pricePct: inv.organization.matchPriceTolerancePct, qtyPct: inv.organization.matchQtyTolerancePct },
  });

  // Only an invoice still awaiting a decision is re-matched; approved, rejected and paid ones are final.
  const auto = mayApprove && result.status === "MATCHED" && inv.organization.invoiceAutoApprove && !result.issues.some(i => i.review);
  const moved = await prisma.invoice.updateMany({
    where: { id: inv.id, status: { in: ["RECEIVED", "MATCHED", "EXCEPTION"] } },
    data: { status: auto ? "APPROVED" : result.status, matchResult: result as unknown as Prisma.InputJsonValue, ...(auto && { siteId: from?.id ?? null }), ...(auto && { approvedAt: new Date(), approvedById: null, approvalNote: "Approved automatically, because everything matched" }) },
  });
  if (moved.count > 0 && auto) await logAudit({ organizationId: inv.organizationId, userName: "Auto-match", action: "APPROVED", entity: "INVOICE", entityId: inv.id, entityLabel: `${inv.internalNumber} (${inv.invoiceNumber})`, details: { auto: true } });
  if (moved.count > 0 && auto) tellOthers(inv.organizationId, "INVOICE", inv.id);
  // Once, when it first goes wrong: it's checked again with every delivery.
  if (moved.count > 0 && result.status === "EXCEPTION" && inv.status !== "EXCEPTION") tellChannel(inv.organizationId, { title: "An invoice needs a look", text: `${inv.invoiceNumber} from ${inv.supplier.name} doesn't match what was ordered or received.`, path: `/invoices/${inv.id}`, button: "Open the invoice" });
  if (moved.count > 0 && result.status === "EXCEPTION") wake(inv.organizationId, "invoice-resolver", { invoiceId: inv.id });
  const fresh = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
  return { invoice: fresh, result, autoApproved: moved.count > 0 && auto };
}

/** New goods arriving can turn an exception into a clean match, so re-check what was waiting on this PO. */
export const rematchInvoicesForPo = (purchaseOrderId: string) => rematch({ purchaseOrderId });
/** A supplier being approved clears invoices held only because they weren't. */
export const rematchInvoicesForSupplier = (supplierId: string) => rematch({ supplierId });

async function rematch(which: Prisma.InvoiceWhereInput): Promise<{ checked: number; nowClear: number }> {
  const waiting = await prisma.invoice.findMany({ where: { ...which, status: { in: ["RECEIVED", "MATCHED", "EXCEPTION"] } }, select: { id: true, status: true } });
  let nowClear = 0;
  for (const w of waiting) {
    const r = await matchInvoice(w.id);
    if (r && w.status === "EXCEPTION" && r.result.status === "MATCHED") nowClear++;
  }
  return { checked: waiting.length, nowClear };
}

export type CreateInvoiceInput = {
  organizationId: string; actor: { id: string; name: string };
  supplierId?: string; purchaseOrderId?: string | null; /** Which of the supplier's sites it's from. Left out, it's worked out from the order. */ siteId?: string | null;
  invoiceNumber: string; invoiceDate: Date; dueDate?: Date | null; currency?: string;
  subtotal: number; taxAmount: number; totalAmount: number; notes?: string | null; source?: "STAFF" | "SUPPLIER";
  lines: { poLineId?: string | null; description: string; quantity: number; unitPrice: number; lineTotal: number }[];
};

const TRIES = 8;
export async function createInvoice(i: CreateInvoiceInput): Promise<Result> {
  const po = i.purchaseOrderId ? await prisma.purchaseOrder.findFirst({ where: { id: i.purchaseOrderId, organizationId: i.organizationId }, include: { lineItems: { select: { id: true, glCoaId: true, glCoding: true, glAccount: true } } } }) : null;
  if (i.purchaseOrderId && !po) return { status: 422, json: { error: "Purchase order not found" } };
  const supplierId = i.supplierId ?? po?.supplierId ?? undefined;
  if (!supplierId) return { status: 422, json: { error: "Choose the supplier this invoice is from" } };
  // A line may only point at a line of a PO in this organisation, never another tenant's.
  const wanted = [...new Set(i.lines.map(l => l.poLineId).filter((x): x is string => !!x))];
  const [supplier, known, firstNumber] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: supplierId, organizationId: i.organizationId }, select: { id: true } }),
    wanted.length ? prisma.purchaseOrderLineItem.count({ where: { id: { in: wanted }, purchaseOrder: { organizationId: i.organizationId } } }) : 0,
    nextNumber("INVOICE", i.organizationId),
  ]);
  if (!supplier) return { status: 422, json: { error: "Supplier not found" } };
  if (i.siteId && !(await prisma.supplierSite.findFirst({ where: { id: i.siteId, supplierId }, select: { id: true } }))) return { status: 422, json: { error: "That site doesn't belong to this supplier" } };
  // Each line is booked where its order's line was. Something that wasn't on the order goes with the rest of it.
  const charts = await chartsFor(i.organizationId, true), rest = po && { ...po.lineItems.find(l => codesOf(l) || l.glAccount), id: "" };
  const codeOf = (id: string | null | undefined) => copyCode(withCodes(charts, po?.lineItems.find(l => l.id === id) ?? rest, po?.chartOfAccountId));
  if (known !== wanted.length) return { status: 422, json: { error: "One of the lines refers to a purchase-order line that doesn't exist" } };

  for (let attempt = 0; attempt < TRIES; attempt++) {
    try {
      const invoice = await prisma.invoice.create({
        data: {
          organizationId: i.organizationId, internalNumber: attempt ? await nextNumber("INVOICE", i.organizationId, attempt) : firstNumber, invoiceNumber: i.invoiceNumber.trim(),
          supplierId, purchaseOrderId: po?.id ?? null, siteId: i.siteId || null, invoiceDate: i.invoiceDate, dueDate: i.dueDate ?? dueFromTerms(i.invoiceDate, po?.paymentTerms), currency: (i.currency ?? po?.currency ?? "INR").toUpperCase(),
          subtotal: i.subtotal, taxAmount: i.taxAmount, totalAmount: i.totalAmount, notes: i.notes ?? null, createdById: i.actor.id, source: i.source ?? "STAFF",
          lines: { create: i.lines.map(l => ({ poLineId: l.poLineId ?? null, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, ...codeOf(l.poLineId) })) },
        },
      });
      const [m] = await Promise.all([matchInvoice(invoice.id), logAudit({ organizationId: i.organizationId, userId: i.actor.id, userName: i.actor.name, action: "CREATED", entity: "INVOICE", entityId: invoice.id, entityLabel: `${invoice.internalNumber} (${invoice.invoiceNumber})` })]);
      return { status: 201, json: { invoice: m!.invoice, match: m!.result, autoApproved: m!.autoApproved } };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const target = String((e.meta as { target?: unknown })?.target ?? "");
        if (target.includes("invoiceNumber")) {
          const existing = await prisma.invoice.findFirst({ where: { organizationId: i.organizationId, supplierId, invoiceNumber: i.invoiceNumber.trim() }, select: { id: true, internalNumber: true, status: true } });
          // A rejected invoice steps aside so a corrected one can use the supplier's number. The rejected one stays on record.
          if (existing?.status === "REJECTED" && attempt < TRIES - 1) {
            await prisma.invoice.updateMany({ where: { id: existing.id, status: "REJECTED" }, data: { invoiceNumber: `${i.invoiceNumber.trim()} (rejected, ${existing.internalNumber})` } });
            continue;
          }
          return { status: 409, json: { error: `This supplier's invoice ${i.invoiceNumber.trim()} is already recorded${existing ? ` as ${existing.internalNumber}` : ""}. The same invoice can't be entered twice.` } };
        }
        if (attempt < TRIES - 1) continue; // internal number collided with a concurrent create
      }
      throw e;
    }
  }
  return { status: 500, json: { error: "Could not create the invoice" } };
}

/** Suppliers who sent the invoice themselves hear what happened to it. A failed email never undoes the decision. */
async function tellSupplier(inv: { source: string; purchaseOrderId: string | null; supplier: { contactEmail: string | null; contactName: string | null } }, subject: string, text: string) {
  if (inv.source !== "SUPPLIER") return;
  // The site that had the order sent the invoice, so that's who hears back.
  const site = inv.purchaseOrderId ? (await prisma.purchaseOrder.findUnique({ where: { id: inv.purchaseOrderId }, select: { site: { select: { contactName: true, contactEmail: true } } } }))?.site : null, to = site?.contactEmail ?? inv.supplier.contactEmail;
  if (!to) return;
  const r = await sendEmail({ to, subject, text: `Dear ${greeting(inv.supplier, site)},\n\n${text}` });
  if (r.sent === false) console.error("[invoice] supplier not told:", r.reason);
}

// ─── Decisions ───────────────────────────────────────────────────────────────

/** Approving your own entry is only allowed when nobody else could (a sole Admin) — and is flagged. */
export async function invoiceApprovalVerdict(opts: { organizationId: string; creatorId: string; approver: { id: string; role: string } }): Promise<{ allowed: true; selfApproval: boolean } | { allowed: false; reason: string }> {
  if (opts.approver.role !== "ADMIN" && opts.approver.role !== "PROCUREMENT") return { allowed: false, reason: "Your role can't approve invoices" };
  if (opts.approver.id !== opts.creatorId) return { allowed: true, selfApproval: false };
  const others = await prisma.user.count({ where: { organizationId: opts.organizationId, id: { not: opts.creatorId }, role: { in: ["ADMIN", "PROCUREMENT"] }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] } });
  if (others > 0) return { allowed: false, reason: "You entered this invoice, so someone else has to approve it" };
  if (opts.approver.role !== "ADMIN") return { allowed: false, reason: "You entered this invoice and nobody else can approve it. Ask an Admin, or invite another buyer" };
  return { allowed: true, selfApproval: true };
}

export async function decideInvoice(opts: {
  organizationId: string; actor: { id: string; name: string; role: string }; invoiceId: string;
  action: "approve" | "override" | "reject" | "mark_paid" | "rematch"; reason?: string; reference?: string; paidOn?: string; /** The account whoever paid was shown, so a change in between isn't missed. */ account?: string;
}): Promise<Result> {
  const inv = await prisma.invoice.findFirst({ where: { id: opts.invoiceId, organizationId: opts.organizationId }, include: { supplier: { select: { contactEmail: true, contactName: true } }, organization: { select: { name: true } }, purchaseOrder: { select: { siteId: true } } } });
  if (!inv) return { status: 404, json: { error: "Not found" } };
  const label = `${inv.internalNumber} (${inv.invoiceNumber})`;
  const audit = (action: "APPROVED" | "REJECTED" | "UPDATED", details: Record<string, unknown>) => logAudit({ organizationId: opts.organizationId, userId: opts.actor.id, userName: opts.actor.name, action, entity: "INVOICE", entityId: inv.id, entityLabel: label, details });
  const wrong = (needs: string) => ({ status: 422, json: { error: `Only ${needs} invoices can be ${{ approve: "approved", override: "approved this way", reject: "rejected", mark_paid: "marked as paid", rematch: "checked again" }[opts.action]}. Reload to see where this one stands.` } });

  if (opts.action === "rematch") {
    if (!["RECEIVED", "MATCHED", "EXCEPTION"].includes(inv.status)) return wrong("unresolved");
    const m = await matchInvoice(inv.id);
    return { status: 200, json: { invoice: m!.invoice, match: m!.result, autoApproved: m!.autoApproved } };
  }

  if (opts.action === "approve" || opts.action === "override") {
    const overriding = opts.action === "override";
    if (overriding ? inv.status !== "EXCEPTION" : inv.status !== "MATCHED") return wrong(overriding ? "exception" : "matched");
    if (overriding) {
      if (opts.actor.role !== "ADMIN") return { status: 403, json: { error: "Only an Admin can approve an invoice that failed its match" } };
      if ((opts.reason ?? "").trim().length < 10) return { status: 422, json: { error: "Explain why you're approving despite the exceptions (at least a sentence). It goes in the audit trail" } };
    }
    // A supplier-submitted invoice has no staff author, so nobody is barred from approving it as "their own".
    const v = await invoiceApprovalVerdict({ organizationId: opts.organizationId, creatorId: inv.source === "SUPPLIER" ? "" : inv.createdById, approver: opts.actor });
    if (v.allowed === false) return { status: 403, json: { error: v.reason } };
    // Things may have changed since it matched (the supplier blocked, the order revised), so look again before clearing money.
    if (!overriding) {
      const again = await matchInvoice(inv.id, { mayApprove: false });
      if (again?.result.status !== "MATCHED") return { status: 409, json: { error: "Something changed since this was checked, and it doesn't match any more. See what's wrong before deciding." } };
    }
    const from = (await payBook(inv.supplierId)).from(inv.siteId, inv.purchaseOrder?.siteId);
    const done = await prisma.invoice.updateMany({ where: { id: inv.id, status: inv.status }, data: { status: "APPROVED", approvedById: opts.actor.id, approvedAt: new Date(), approvalNote: opts.reason?.trim() ?? null, overridden: overriding, siteId: from?.id ?? null } });
    if (done.count === 0) return { status: 409, json: { error: "This invoice was just changed by someone else. Reload and try again" } };
    await audit("APPROVED", { overridden: overriding, reason: opts.reason, ...(v.selfApproval && { selfApproved: true, note: "No other approver was available" }), ...(overriding && { exceptions: ((inv.matchResult as { issues?: { code: string }[] } | null)?.issues ?? []).filter(x => x).map(x => x.code) }) });
    tellOthers(opts.organizationId, "INVOICE", inv.id);
    return { status: 200, json: { invoice: await prisma.invoice.findUnique({ where: { id: inv.id } }), selfApproval: v.selfApproval } };
  }

  if (opts.action === "reject") {
    if (!["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"].includes(inv.status)) return wrong("unpaid");
    if (inv.status === "APPROVED" && opts.actor.role !== "ADMIN") return { status: 403, json: { error: "Only an Admin can stop an invoice that's already approved" } };
    if ((opts.reason ?? "").trim().length < 3) return { status: 422, json: { error: "Say why you're rejecting it" } };
    const done = await prisma.invoice.updateMany({ where: { id: inv.id, status: inv.status }, data: { status: "REJECTED", rejectionReason: opts.reason!.trim() } });
    if (done.count === 0) return { status: 409, json: { error: "This invoice was just changed by someone else. Reload and try again" } };
    await audit("REJECTED", { reason: opts.reason, ...(inv.status === "APPROVED" && { wasApproved: true }) });
    await tellSupplier(inv, `Invoice ${inv.invoiceNumber} wasn't accepted`, `${inv.organization.name} couldn't accept invoice ${inv.invoiceNumber}.\n\nReason: ${opts.reason!.trim()}\n\nYou can send a corrected invoice with the same number in the supplier portal.`);
    return { status: 200, json: { invoice: await prisma.invoice.findUnique({ where: { id: inv.id } }) } };
  }

  // mark_paid
  if (inv.status !== "APPROVED") return wrong("approved");
  if (!(opts.reference ?? "").trim()) return { status: 422, json: { error: "Enter the payment reference (e.g. the bank transfer or UTR number)" } };
  const paidAt = opts.paidOn ? new Date(opts.paidOn) : new Date();
  if (paidAt.getTime() > Date.now() + 86_400_000) return { status: 422, json: { error: "The payment date can't be in the future" } };
  const book = await payBook(inv.supplierId), from = book.from(inv.siteId, inv.purchaseOrder?.siteId), to = book.to(from?.id), into = to.kind === "account" ? to.account : null;
  if (to.kind === "hold") return { status: 422, json: { error: `${holdText(to)} It can be marked as paid once an account is approved` } };
  if (opts.account && opts.account !== (into?.id ?? "none")) return { status: 409, json: { error: `The account to pay changed while this page was open${into ? `. It's now ${into.text}` : ""}. Check where the money went, then try again` } };
  const done = await prisma.invoice.updateMany({ where: { id: inv.id, status: "APPROVED" }, data: { status: "PAID", paidAt, paymentReference: opts.reference!.trim().slice(0, 100), paidInto: into?.text ?? null, siteId: from?.id ?? null } });
  if (done.count === 0) return { status: 409, json: { error: "This invoice was just changed by someone else. Reload and try again" } };
  await audit("UPDATED", { paid: true, reference: opts.reference, ...(into && { into: into.text }) });
  await tellSupplier(inv, `Invoice ${inv.invoiceNumber} has been paid`, `${inv.organization.name} has paid invoice ${inv.invoiceNumber}: ${money(num(inv.totalAmount), inv.currency)}.\n\nPayment reference: ${opts.reference!.trim()}`);
  return { status: 200, json: { invoice: await prisma.invoice.findUnique({ where: { id: inv.id } }) } };
}
