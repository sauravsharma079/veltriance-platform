import { Prisma } from "@prisma/client";
import { codesOf, codeString, partKind, type CodeChart, type Coded, type Codes, type Coding } from "@/lib/account-codes";
import { prisma } from "@/lib/prisma";

/** This workspace's charts with everything that can be chosen from. `all` adds what's no longer offered, for reading old records. */
export async function chartsFor(organizationId: string, all = false): Promise<CodeChart[]> {
  const charts = await prisma.chartOfAccount.findMany({
    where: { organizationId, ...(!all && { isActive: true }) }, orderBy: { name: "asc" },
    select: { id: true, name: true, code: true, currency: true, isActive: true, segments: { orderBy: { position: "asc" }, select: { position: true, name: true, isRequired: true, linkedLookupType: true, values: { ...(!all && { where: { isActive: true } }), orderBy: { code: "asc" }, select: { code: true, description: true } } } } },
  });
  const lists = [...new Set(charts.flatMap(c => c.segments.flatMap(s => (s.linkedLookupType ? [s.linkedLookupType] : []))))];
  const entries = lists.length ? await prisma.lookup.findMany({ where: { organizationId, type: { in: lists }, ...(!all && { active: true }) }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { type: true, code: true, label: true } }) : [];
  return charts.map(c => ({
    id: c.id, name: c.name, code: c.code, currency: c.currency, active: c.isActive,
    parts: c.segments.map(s => {
      const options = s.linkedLookupType ? entries.filter(e => e.type === s.linkedLookupType).map(e => ({ code: e.code, label: e.label })) : s.values.map(v => ({ code: v.code, label: v.description }));
      return { position: s.position, name: s.name, kind: partKind(s.name, s.linkedLookupType), needed: s.isRequired && options.length > 0, options };
    }),
  }));
}

/** What this category was last booked to. */
export async function usualCoding(organizationId: string, charts: CodeChart[], category: string | null | undefined): Promise<Coding | null> {
  if (!category || charts.length === 0) return null;
  const last = await prisma.requisitionLineItem.findFirst({
    where: { glCoaId: { in: charts.map(c => c.id) }, glCoding: { not: Prisma.DbNull }, requisition: { organizationId, category: { equals: category, mode: "insensitive" }, status: { notIn: ["DRAFT", "REJECTED", "CANCELLED"] } } },
    orderBy: { createdAt: "desc" }, select: { glCoaId: true, glCoding: true },
  });
  const codes = last && codesOf(last);
  return codes ? { chartId: last.glCoaId!, codes } : null;
}

/** The three columns every line keeps its code in. The text is what accounts systems read. */
export function codeColumns(chartId: string | null | undefined, codes: Codes | null | undefined) {
  const text = codeString(codes);
  return text && chartId ? { glCoaId: chartId, glCoding: codes as Prisma.InputJsonValue, glAccount: text } : {};
}
/** Hands a code on from one record's line to the next, such as an order's to its invoice's. */
export function copyCode(x: Coded | null | undefined) {
  const codes = x && codesOf(x);
  return codes ? { glCoaId: x.glCoaId ?? undefined, glCoding: codes as Prisma.InputJsonValue, glAccount: codeString(codes) } : x?.glAccount ? { glCoaId: x.glCoaId ?? undefined, glAccount: x.glAccount } : {};
}

type CodedRequest = { chartOfAccountId: string | null; glCoding: unknown; lineItems: (Coded & { description: string })[] };
export const CODED_REQUEST = { chartOfAccountId: true, glCoding: true, lineItems: { select: { description: true, partNumber: true, supplierId: true, glCoaId: true, glCoding: true, glAccount: true } } } as const;
/** The code for something ordered for a request: the matching item's, or the request's own when the wording changed on the way. */
export function codeFromRequest(r: CodedRequest | null | undefined, description: string) {
  if (!r) return {};
  const has = (x: Coded) => !!codesOf(x) || !!x.glAccount, all = { glCoaId: r.chartOfAccountId, glCoding: r.glCoding };
  const line = r.lineItems.find(l => l.description.trim().toLowerCase() === description.trim().toLowerCase() && has(l));
  return copyCode(line ?? (codesOf(all) ? all : r.lineItems.find(has)));
}
