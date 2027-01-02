import { day, money } from "@/lib/format";
import type { Revision } from "@/lib/po-revise";

type Order = { currency: string; paymentTerms: string | null; deliveryAddress: string | null; notes: string | null; expectedDelivery: Date | null; lineItems: { id: string; description: string; quantity: unknown; unitPrice: unknown }[] };

/** What a change order would do, one line for each thing that would be different. Empty when nothing would. Pure. */
export function changeSummary(po: Order, v: Revision): string[] {
  const out: string[] = [];
  for (const c of v.lineItems) {
    const l = po.lineItems.find(x => x.id === c.id); if (!l) continue;
    if (Number(l.quantity) !== c.quantity) out.push(`${l.description}: quantity ${Number(l.quantity)} to ${c.quantity}`);
    if (Number(l.unitPrice) !== c.unitPrice) out.push(`${l.description}: price ${money(Number(l.unitPrice), po.currency)} to ${money(c.unitPrice, po.currency)}`);
  }
  if (v.paymentTerms !== undefined && v.paymentTerms !== (po.paymentTerms ?? "")) out.push(`Payment terms: ${v.paymentTerms || "none"}`);
  if (v.deliveryAddress !== undefined && v.deliveryAddress !== (po.deliveryAddress ?? "")) out.push(`Deliver to: ${v.deliveryAddress || "not set"}`);
  if (v.expectedDelivery !== undefined && v.expectedDelivery?.getTime() !== po.expectedDelivery?.getTime()) out.push(`Due: ${v.expectedDelivery ? day(v.expectedDelivery) : "no date"}`);
  if (v.notes !== undefined && v.notes !== (po.notes ?? "")) out.push(`Note: ${v.notes || "removed"}`);
  return out;
}
