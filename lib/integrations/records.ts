import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

// What other systems are told about a supplier, an order or an invoice. Each connector turns these into its own system's words.
// Bank accounts are left out on purpose: whoever pays from there enters them there, after checking them with the supplier.

export type SupplierRecord = { kind: "SUPPLIER"; id: string; number: string; name: string; legalName: string | null; taxId: string | null; email: string | null; phone: string | null; contact: string | null; website: string | null; address: { line1: string | null; line2: string | null; city: string | null; state: string | null; postalCode: string | null; country: string | null }; paymentTerms: string | null; currency: string | null; category: string | null; active: boolean };
export type Line = { description: string; quantity: number; unit: string | null; price: number; total: number };
export type OrderRecord = { kind: "ORDER"; id: string; number: string; date: string; expected: string | null; currency: string; lines: Line[]; tax: number; total: number; title: string | null; supplier: SupplierRecord };
export type InvoiceRecord = { kind: "INVOICE"; id: string; number: string; ours: string; date: string; due: string | null; currency: string; lines: Line[]; tax: number; total: number; order: string | null; supplier: SupplierRecord };
export type AnyRecord = SupplierRecord | OrderRecord | InvoiceRecord;
export type Entity = AnyRecord["kind"];

const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const SUPPLIER = { id: true, name: true, code: true, taxId: true, website: true, contactName: true, contactEmail: true, contactPhone: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true, paymentTerms: true, currency: true, category: true, status: true, approvedAt: true, onboardingProfile: { select: { legalName: true, gstNumber: true, taxIdValue: true } } } as const;
type Loaded = { id: string; name: string; code: string | null; taxId: string | null; website: string | null; contactName: string | null; contactEmail: string | null; contactPhone: string | null; addressLine1: string | null; addressLine2: string | null; city: string | null; state: string | null; postalCode: string | null; country: string | null; paymentTerms: string | null; currency: string | null; category: string | null; status: string; onboardingProfile: { legalName: string | null; gstNumber: string | null; taxIdValue: string | null } | null };
const supplierOf = (s: Loaded): SupplierRecord => ({
  kind: "SUPPLIER", id: s.id, number: s.code ?? s.id.slice(0, 8), name: s.name, legalName: s.onboardingProfile?.legalName ?? null, taxId: s.taxId ?? s.onboardingProfile?.gstNumber ?? s.onboardingProfile?.taxIdValue ?? null, email: s.contactEmail, phone: s.contactPhone, contact: s.contactName, website: s.website,
  address: { line1: s.addressLine1, line2: s.addressLine2, city: s.city, state: s.state, postalCode: s.postalCode, country: s.country }, paymentTerms: s.paymentTerms, currency: s.currency, category: s.category, active: s.status === "ACTIVE",
});

/** The record as it is now, or why it isn't ready to leave. */
export async function loadRecord(organizationId: string, entity: Entity, id: string): Promise<AnyRecord | { not: string }> {
  const where = { id, organizationId };
  if (entity === "SUPPLIER") {
    const s = await prisma.supplier.findFirst({ where, select: SUPPLIER });
    // In review, they stay as they were there. Turned down, they were never a supplier.
    return !s ? { not: "It no longer exists" } : s.status === "PENDING_APPROVAL" || (s.status !== "ACTIVE" && !s.approvedAt) ? { not: `${s.name} isn't approved` } : supplierOf(s);
  }
  if (entity === "ORDER") {
    const o = await prisma.purchaseOrder.findFirst({ where, select: { id: true, poNumber: true, status: true, issuedAt: true, createdAt: true, expectedDelivery: true, currency: true, taxAmount: true, totalAmount: true, requisition: { select: { title: true } }, supplier: { select: SUPPLIER }, lineItems: { orderBy: { id: "asc" }, select: { description: true, quantity: true, unit: true, unitPrice: true, lineTotal: true } } } });
    if (!o?.supplier) return { not: o ? "The order has no supplier" : "It no longer exists" };
    if (o.status === "DRAFT" || o.status === "CANCELLED") return { not: "The order isn't with the supplier" };
    return { kind: "ORDER", id: o.id, number: o.poNumber, date: iso(o.issuedAt ?? o.createdAt)!, expected: iso(o.expectedDelivery), currency: o.currency, tax: Number(o.taxAmount), total: Number(o.totalAmount), title: o.requisition?.title ?? null, supplier: supplierOf(o.supplier), lines: o.lineItems.map(l => ({ description: l.description, quantity: Number(l.quantity), unit: l.unit, price: Number(l.unitPrice), total: Number(l.lineTotal) })) };
  }
  const i = await prisma.invoice.findFirst({ where, select: { id: true, invoiceNumber: true, internalNumber: true, status: true, invoiceDate: true, dueDate: true, currency: true, taxAmount: true, totalAmount: true, purchaseOrder: { select: { poNumber: true } }, supplier: { select: SUPPLIER }, lines: { orderBy: { id: "asc" }, select: { description: true, quantity: true, unitPrice: true, lineTotal: true } } } });
  if (!i) return { not: "It no longer exists" };
  if (i.status !== "APPROVED" && i.status !== "PAID") return { not: "The invoice isn't approved" };
  return { kind: "INVOICE", id: i.id, number: i.invoiceNumber, ours: i.internalNumber, date: iso(i.invoiceDate)!, due: iso(i.dueDate), currency: i.currency, tax: Number(i.taxAmount), total: Number(i.totalAmount), order: i.purchaseOrder?.poNumber ?? null, supplier: supplierOf(i.supplier), lines: i.lines.map(l => ({ description: l.description, quantity: Number(l.quantity), unit: null, price: Number(l.unitPrice), total: Number(l.lineTotal) })) };
}

/** Pure: changes whenever the other system would be told something different. An order isn't different because its supplier moved. */
export const printOf = (r: AnyRecord) => createHash("sha256").update(JSON.stringify(r.kind === "SUPPLIER" ? r : { ...r, supplier: r.supplier.id })).digest("hex");

/** Pure: the lines as amounts that add up to the total, tax last. Accounting systems book amounts, not quantities. */
export function amounts(r: { lines: Line[]; tax: number; total: number }): { text: string; amount: number }[] {
  const cents = (n: number) => Math.round(n * 100) / 100, out = r.lines.filter(l => l.total !== 0).map(l => ({ text: l.quantity === 1 ? l.description : `${l.quantity} × ${l.description}`, amount: cents(l.total) }));
  if (r.tax) out.push({ text: "Tax", amount: cents(r.tax) });
  const left = cents(r.total - out.reduce((n, l) => n + l.amount, 0));
  if (left) out.push({ text: "Difference to the total", amount: left });
  return out;
}

let codes: Map<string, string> | null = null;
/** Pure: "India" is IN. Null for a country we can't be sure of. */
export function countryCode(name: string | null): string | null {
  const n = name?.trim().toLowerCase();
  if (!n) return null;
  if (!codes) {
    codes = new Map([["usa", "US"], ["united states of america", "US"], ["uk", "GB"], ["great britain", "GB"], ["england", "GB"], ["uae", "AE"]]);
    const names = new Intl.DisplayNames(["en"], { type: "region" }), A = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    for (const a of A) for (const b of A) { const c = a + b, label = names.of(c); if (label && label !== c && !["EU", "EZ", "UN", "UK", "XA", "XB", "ZZ"].includes(c)) { codes.set(label.toLowerCase(), c); codes.set(c.toLowerCase(), c); } }
  }
  return codes.get(n) ?? null;
}
