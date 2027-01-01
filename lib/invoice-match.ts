// Three-way match: does the supplier's invoice agree with what we ORDERED (the PO), what we
// RECEIVED (accepted goods) and what has ALREADY been invoiced? Pure and deterministic — no
// database, no model — so every rule is explainable to an auditor and testable on its own.
//
// Money is compared in whole cents. Comparing floats directly would flag 0.1 + 0.2 ≠ 0.3.

export type MatchTolerances = { pricePct: number; qtyPct: number };

export type MatchInput = {
  invoice: {
    supplierId: string; currency: string; invoiceDate: Date;
    subtotal: number; taxAmount: number; totalAmount: number;
    lines: { poLineId: string | null; description: string; quantity: number; unitPrice: number; lineTotal: number }[];
  };
  po: { supplierId: string | null; currency: string; status: string; subtotal?: number; taxAmount?: number; lines: { id: string; description: string; quantity: number; unitPrice: number; receivedQty: number; /** Work, which gets done rather than received. */ service?: boolean }[] } | null;
  /** Quantity per PO line already sitting on OTHER live (not rejected) invoices. */
  invoicedElsewhere: Record<string, number>;
  /** Tax already billed on this PO by other live invoices. */
  taxElsewhere?: number;
  /** Other invoices from the same supplier on the same PO for the same total — a likely re-send of the same bill. */
  similarInvoices: { invoiceNumber: string }[];
  tolerances: MatchTolerances;
  /** The supplier's onboarding status — we don't pay vendors who aren't approved. */
  supplierStatus?: string;
  /** What's wrong with where it would be paid: nowhere approved yet, or not where a bill for this order would usually go. */
  payTo?: { hold?: string | null; unusual?: string | null };
  now?: Date;
};

/** blocking: fails the match. review: passes, but a person has to look before it can be paid. */
export type MatchIssue = { code: string; blocking: boolean; review?: boolean; message: string; poLineId?: string };
export type LineMatch = {
  poLineId: string | null; description: string;
  ordered: number | null; received: number | null; invoicedBefore: number; invoicedNow: number;
  poUnitPrice: number | null; invoiceUnitPrice: number; priceVariancePct: number | null; ok: boolean;
};
export type MatchResult = { status: "MATCHED" | "EXCEPTION"; issues: MatchIssue[]; lines: LineMatch[]; checkedAt: string };

const cents = (n: number) => Math.round(n * 100);
const money = (n: number, cur: string) => `${cur} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function threeWayMatch(input: MatchInput): MatchResult {
  const { invoice, po, tolerances } = input;
  const issues: MatchIssue[] = [];
  const lines: LineMatch[] = [];
  const add = (code: string, message: string, blocking = true, poLineId?: string) => issues.push({ code, blocking, message, ...(poLineId && { poLineId }) });

  // ── header ──
  if (input.supplierStatus && input.supplierStatus !== "ACTIVE")
    add("SUPPLIER_NOT_ACTIVE", input.supplierStatus === "PENDING_APPROVAL" ? "This supplier hasn't completed onboarding, so they can't be paid yet." : `This supplier is ${input.supplierStatus.toLowerCase()} and can't be paid.`);
  if (input.payTo?.hold) add("NO_SITE_ACCOUNT", input.payTo.hold);
  if (input.payTo?.unusual) issues.push({ code: "OTHER_SITE", blocking: false, review: true, message: input.payTo.unusual });
  if (!po) add("NO_PO", "This invoice isn't linked to a purchase order, so there is nothing to match it against.");
  else {
    if (po.supplierId && po.supplierId !== invoice.supplierId) add("SUPPLIER_MISMATCH", "The invoice is from a different supplier than the one the purchase order was placed with.");
    if (po.currency !== invoice.currency) add("CURRENCY_MISMATCH", `The invoice is in ${invoice.currency} but the purchase order is in ${po.currency}.`);
    if (["DRAFT", "CANCELLED"].includes(po.status)) add("PO_NOT_ISSUED", `The purchase order is ${po.status.toLowerCase()}, so nothing is on order.`);
  }

  // ── arithmetic: the document has to add up on its own ──
  const sumLines = invoice.lines.reduce((s, l) => s + cents(l.lineTotal), 0);
  const slack = Math.max(1, invoice.lines.length); // one cent of rounding per line is normal
  if (Math.abs(sumLines - cents(invoice.subtotal)) > slack) add("SUBTOTAL_MISMATCH", `The lines add up to ${money(sumLines / 100, invoice.currency)} but the invoice subtotal says ${money(invoice.subtotal, invoice.currency)}.`);
  if (Math.abs(cents(invoice.subtotal) + cents(invoice.taxAmount) - cents(invoice.totalAmount)) > 1) add("TOTAL_MISMATCH", `Subtotal plus tax is ${money((cents(invoice.subtotal) + cents(invoice.taxAmount)) / 100, invoice.currency)} but the invoice total says ${money(invoice.totalAmount, invoice.currency)}.`);
  const now = input.now ?? new Date();
  if (invoice.invoiceDate.getTime() > now.getTime() + 86_400_000) add("FUTURE_DATED", "The invoice is dated in the future.", false);
  for (const s of input.similarInvoices) add("POSSIBLE_DUPLICATE", `Same supplier, purchase order and amount as invoice ${s.invoiceNumber}. This may be the same bill sent again.`);

  // ── tax: nobody agreed to an amount of tax the order doesn't mention ──
  const tax = cents(invoice.taxAmount), poTax = cents(po?.taxAmount ?? 0), poNet = cents(po?.subtotal ?? 0);
  if (po && tax > 0) {
    const before = cents(input.taxElsewhere ?? 0), rate = invoice.subtotal > 0 ? (invoice.taxAmount / invoice.subtotal) * 100 : null;
    const shown = rate === null ? "" : ` (${rate.toFixed(1)}%)`;
    if (poTax > 0 && tax + before > poTax * (1 + tolerances.pricePct / 100) + slack)
      add("TAX_HIGHER", `The tax is ${money(invoice.taxAmount, invoice.currency)}${before ? ` on top of ${money(before / 100, invoice.currency)} already billed` : ""}, but the whole order only has ${money(poTax / 100, invoice.currency)} of tax.`);
    else if (poTax === 0 || poNet === 0) issues.push({ code: "TAX_NOT_ON_ORDER", blocking: false, review: true, message: `The order doesn't mention tax, and this invoice adds ${money(invoice.taxAmount, invoice.currency)}${shown}. Check that it's right before paying.` });
    else if (tax > (cents(invoice.subtotal) * poTax) / poNet * (1 + tolerances.pricePct / 100) + slack) issues.push({ code: "TAX_RATE", blocking: false, review: true, message: `The tax rate${shown} is higher than on the order (${((poTax / poNet) * 100).toFixed(1)}%). Check that it's right before paying.` });
  }

  // ── lines: price and quantity ──
  const usedHere = new Map<string, number>(); // the same order line can appear twice on one invoice
  const poLines = new Map((po?.lines ?? []).map(l => [l.id, l]));
  for (const l of invoice.lines) {
    if (cents(l.quantity * l.unitPrice) !== cents(l.lineTotal) && Math.abs(cents(l.quantity * l.unitPrice) - cents(l.lineTotal)) > 1)
      add("LINE_MATH", `"${l.description}": ${l.quantity} × ${l.unitPrice} is not ${l.lineTotal}.`, true, l.poLineId ?? undefined);

    const pl = l.poLineId ? poLines.get(l.poLineId) : undefined;
    if (!pl) {
      if (po) add("LINE_NOT_ON_PO", `"${l.description}" isn't a line on the purchase order.`, true, l.poLineId ?? undefined);
      lines.push({ poLineId: l.poLineId, description: l.description, ordered: null, received: null, invoicedBefore: 0, invoicedNow: l.quantity, poUnitPrice: null, invoiceUnitPrice: l.unitPrice, priceVariancePct: null, ok: false });
      continue;
    }
    let ok = true;
    const before = Math.round(((input.invoicedElsewhere[pl.id] ?? 0) + (usedHere.get(pl.id) ?? 0)) * 100) / 100;
    usedHere.set(pl.id, (usedHere.get(pl.id) ?? 0) + l.quantity);
    const variance = pl.unitPrice > 0 ? ((l.unitPrice - pl.unitPrice) / pl.unitPrice) * 100 : null;
    if (pl.unitPrice === 0 && l.unitPrice > 0) {
      ok = false; add("PRICE_HIGHER", `"${pl.description}": invoiced at ${l.unitPrice} but it's free on the purchase order.`, true, pl.id);
    } else if (variance !== null && variance > tolerances.pricePct + 1e-9) {
      ok = false; add("PRICE_HIGHER", `"${pl.description}": invoiced at ${l.unitPrice} but the purchase order price is ${pl.unitPrice} (${variance.toFixed(1)}% over; ${tolerances.pricePct}% is allowed).`, true, pl.id);
    } else if (variance !== null && variance < -(tolerances.pricePct + 1e-9)) {
      add("PRICE_LOWER", `"${pl.description}": invoiced at ${l.unitPrice}, below the purchase order price of ${pl.unitPrice}.`, false, pl.id);
    }
    const allowed = pl.receivedQty * (1 + tolerances.qtyPct / 100);
    if (l.quantity + before > allowed + 1e-9) {
      ok = false;
      add(pl.receivedQty === 0 ? "NOT_RECEIVED" : "OVER_INVOICED",
        pl.receivedQty === 0
          ? `"${pl.description}": ${pl.service ? "nobody has confirmed the work is done yet" : "nothing has been received yet"}, so it can't be invoiced.`
          : `"${pl.description}": invoiced ${l.quantity}${before ? ` (plus ${before} already billed)` : ""} but only ${pl.receivedQty} ${pl.service ? "done" : "received"}.`, true, pl.id);
    }
    lines.push({ poLineId: pl.id, description: pl.description, ordered: pl.quantity, received: pl.receivedQty, invoicedBefore: before, invoicedNow: l.quantity, poUnitPrice: pl.unitPrice, invoiceUnitPrice: l.unitPrice, priceVariancePct: variance, ok });
  }
  if (invoice.lines.length === 0) add("NO_LINES", "The invoice has no lines.");

  return { status: issues.some(i => i.blocking) ? "EXCEPTION" : "MATCHED", issues, lines, checkedAt: now.toISOString() };
}
