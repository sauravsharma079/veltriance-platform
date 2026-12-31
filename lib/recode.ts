import type { Prisma } from "@prisma/client";
import { codeProblem, codesOf, codeString, withCodes, workOut, type Codes, type Coded } from "@/lib/account-codes";
import { chartsFor, codeColumns } from "@/lib/account-codes-server";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";

// Correcting an account code after the request has gone in. The change follows on to whatever came from the record:
// a request's orders, and their invoices until they're paid.

export type RecordKind = "request" | "order" | "invoice";
type Result = { status: number; json: { error?: string; ok?: true; also?: string[] } };
const UNPAID = ["RECEIVED", "MATCHED", "EXCEPTION", "APPROVED"] as const;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function recode(o: { organizationId: string; actor: { id: string; name: string }; on: RecordKind; id: string; /** One item, or everything on it. */ lineId?: string | null; chartId: string; codes: Codes }): Promise<Result> {
  const no = (error: string, status = 422): Result => ({ status, json: { error } }), where = { id: o.id, organizationId: o.organizationId };
  const charts = await chartsFor(o.organizationId), chart = charts.find(c => c.id === o.chartId);
  if (!chart) return no("That chart of accounts isn't offered any more. Reload the page and choose another");
  // Nothing is guessed here: a part left empty stays empty.
  const w = workOut(charts, { chartId: chart.id, codes: Object.fromEntries(chart.parts.map(p => [String(p.position), o.codes[String(p.position)] ?? ""])) });
  const wrong = codeProblem(charts, w) ?? (Object.keys(w.codes).length ? null : "Choose at least one code");
  if (wrong) return no(wrong);
  const columns = codeColumns(chart.id, w.codes), whole = { chartOfAccountId: chart.id, glCoding: w.codes as Prisma.InputJsonValue }, every = !o.lineId;

  const orders = { select: { id: true, poNumber: true, lineItems: { select: { id: true, description: true } } } } as const;
  let label: string, before: Coded[], entity: "REQUISITION" | "PURCHASE_ORDER" | "INVOICE", down: Prisma.PurchaseOrderGetPayload<typeof orders>[] = [], item: string | null = null, chartBefore: string | null = null;
  if (o.on === "request") {
    const r = await prisma.requisition.findFirst({ where, include: { lineItems: true, purchaseOrders: { where: { status: { not: "CANCELLED" } }, ...orders } } });
    if (!r) return no("Not found", 404);
    if (r.status === "REJECTED" || r.status === "CANCELLED") return no("This request was closed, so its account code stays as it was");
    const lines = r.lineItems.filter(l => every || l.id === o.lineId);
    if (lines.length === 0) return no("That item isn't on this request any more", 404);
    [label, entity, before, chartBefore] = [r.requisitionNumber, "REQUISITION", lines, r.chartOfAccountId]; if (!every) item = lines[0].description;
    down = r.purchaseOrders.map(p => ({ ...p, lineItems: p.lineItems.filter(l => every || same(l.description, lines[0].description)) })).filter(p => p.lineItems.length > 0);
  } else if (o.on === "order") {
    const p = await prisma.purchaseOrder.findFirst({ where, include: { lineItems: true } });
    if (!p) return no("Not found", 404);
    if (p.status === "CANCELLED") return no("This order was cancelled, so its account code stays as it was");
    const lines = p.lineItems.filter(l => every || l.id === o.lineId);
    if (lines.length === 0) return no("That item isn't on this order any more", 404);
    [label, entity, before, chartBefore] = [p.poNumber, "PURCHASE_ORDER", lines, p.chartOfAccountId]; if (!every) item = lines[0].description;
    down = [{ id: p.id, poNumber: p.poNumber, lineItems: lines }];
  } else {
    const i = await prisma.invoice.findFirst({ where, include: { lines: true } });
    if (!i) return no("Not found", 404);
    if (i.status === "REJECTED") return no("This invoice was rejected, so its account code stays as it was");
    const lines = i.lines.filter(l => every || l.id === o.lineId);
    if (lines.length === 0) return no("That item isn't on this invoice any more", 404);
    [label, entity, before] = [i.invoiceNumber, "INVOICE", lines]; if (!every) item = lines[0].description;
  }

  const also: { entity: "PURCHASE_ORDER" | "INVOICE"; id: string; label: string }[] = [];
  await prisma.$transaction(async tx => {
    if (o.on === "request") {
      await tx.requisitionLineItem.updateMany({ where: { requisitionId: o.id, ...(!every && { id: o.lineId! }) }, data: columns });
      if (every) await tx.requisition.update({ where: { id: o.id }, data: whole });
    }
    if (o.on === "invoice") return void await tx.invoiceLine.updateMany({ where: { invoiceId: o.id, ...(!every && { id: o.lineId! }) }, data: columns });
    for (const p of down) {
      const ids = p.lineItems.map(l => l.id);
      await tx.purchaseOrderLineItem.updateMany({ where: { id: { in: ids } }, data: columns });
      if (every) await tx.purchaseOrder.update({ where: { id: p.id }, data: whole });
      if (o.on === "request") also.push({ entity: "PURCHASE_ORDER", id: p.id, label: p.poNumber });
      const invoices = await tx.invoice.findMany({ where: { purchaseOrderId: p.id, status: { in: [...UNPAID] }, ...(!every && { lines: { some: { poLineId: { in: ids } } } }) }, select: { id: true, invoiceNumber: true } });
      if (invoices.length === 0) continue;
      await tx.invoiceLine.updateMany({ where: { invoiceId: { in: invoices.map(i => i.id) }, ...(!every && { poLineId: { in: ids } }) }, data: columns });
      also.push(...invoices.map(i => ({ entity: "INVOICE" as const, id: i.id, label: i.invoiceNumber })));
    }
  });
  const old = [...new Set(before.map(l => codeString(codesOf(withCodes(charts, l, chartBefore) ?? l)) || l.glAccount || "none"))].join(", ");
  const details = { accountCode: { from: old, to: codeString(w.codes) }, ...(item && { item }) };
  await Promise.all([
    logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "UPDATED", entity, entityId: o.id, entityLabel: label, details }),
    ...also.map(x => logAudit({ organizationId: o.organizationId, userId: o.actor.id, userName: o.actor.name, action: "UPDATED", entity: x.entity, entityId: x.id, entityLabel: x.label, details: { accountCode: { to: codeString(w.codes) }, changedOn: label, ...(item && { item }) } })),
  ]);
  return { status: 200, json: { ok: true, also: also.map(x => x.label) } };
}
