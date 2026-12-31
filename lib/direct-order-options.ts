import type { AboutOptions } from "@/components/DirectOrder";
import { workspaceCurrency } from "@/lib/intake/assist";
import { listValues } from "@/lib/list-values";
import { prisma } from "@/lib/prisma";

/** What to choose from when saying what an order is for. */
export async function aboutOptions(org: string, me: { department: string | null; costCenter: string | null }): Promise<AboutOptions> {
  const [lists, questions] = await Promise.all([
    listValues(org),
    prisma.customField.findMany({ where: { organizationId: org, entity: "REQUISITION", active: true }, orderBy: { sortOrder: "asc" }, select: { fieldKey: true, name: true, fieldType: true, required: true, options: true, helpText: true, categories: true } }),
  ]);
  return { ...lists, questions, department: me.department ?? "", costCenter: me.costCenter ?? "" };
}

const COMMON = ["INR", "USD", "EUR", "GBP", "AUD", "CAD", "SGD", "AED"];
export const currenciesFor = (currency: string) => [...new Set([currency, ...COMMON])];
export async function newOrderOptions(org: string) {
  const [currency, suppliers, approved] = await Promise.all([
    workspaceCurrency(org),
    prisma.supplier.findMany({ where: { organizationId: org, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, contactEmail: true, paymentTerms: true, poTransmissionMethod: true, cxmlEndpoint: true } }),
    prisma.requisition.findMany({ where: { organizationId: org, status: "APPROVED", OR: [{ requireSourcing: false }, { sourcingEventId: { not: null } }] }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, requisitionNumber: true, title: true, currency: true, totalAmount: true, purchaseOrders: { where: { status: { not: "CANCELLED" } }, select: { totalAmount: true } } } }),
  ]);
  return {
    currency, currencies: currenciesFor(currency),
    suppliers: suppliers.map(s => ({ id: s.id, name: s.name, email: s.contactEmail ?? "", terms: s.paymentTerms ?? "", method: s.poTransmissionMethod ?? "EMAIL", endpoint: s.cxmlEndpoint ?? "" })),
    requests: approved.map(r => ({ id: r.id, number: r.requisitionNumber, title: r.title, currency: r.currency, left: Math.round((Number(r.totalAmount) - r.purchaseOrders.reduce((n, o) => n + Number(o.totalAmount), 0)) * 100) / 100 })).filter(r => r.left > 0),
  };
}
