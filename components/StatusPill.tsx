import { CONTRACT_STATUS } from "@/lib/contract-rules";
import { approvalOf } from "@/lib/order-approval";
import { INVOICE_STATUS } from "@/lib/invoice-rules";
import { ORDER_STATUS } from "@/lib/order-status";
import { ARRIVED, RECEIPT_STATUS, stateOf } from "@/lib/receipts";
import { DOC_STATUS, RISK_WORDS, SUPPLIER_STATUS } from "@/lib/supplier-rules";
import { REQUISITION_STATUS, type Tone } from "@/lib/requisition-status";
import { SOURCING_STATUS } from "@/lib/sourcing-rules";

const TONE: Record<Tone, string> = {
  waiting: "bg-amber-100 text-amber-900", good: "bg-emerald-100 text-emerald-900", bad: "bg-red-100 text-red-800", quiet: "bg-gray-200 text-gray-700",
};

export const TonePill = ({ label, tone }: { label: string; tone: Tone }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[tone]}`}>{label}</span>;

function Pill({ status, words }: { status: string; words: Record<string, { label: string; tone: Tone }> }) {
  const s = words[status] ?? { label: status.replace(/_/g, " ").toLowerCase(), tone: "quiet" as const };
  return <TonePill {...s} />;
}
export const RequisitionStatusPill = ({ status }: { status: string }) => <Pill status={status} words={REQUISITION_STATUS} />;
/** With the whole order, an unsent one also says whether it may go out yet. */
export function OrderStatusPill({ status, order }: { status: string; order?: Parameters<typeof approvalOf>[0] }) {
  const approval = status === "DRAFT" && order ? approvalOf(order) : "given";
  return approval === "waiting" ? <TonePill label="In approval" tone="waiting" /> : approval === "needed" ? <TonePill label="Needs approval" tone="waiting" /> : <Pill status={status} words={ORDER_STATUS} />;
}
/** Whether that receipt finished the order, left some to come, or was taken back. */
export const ReceiptStatusPill = ({ receipt }: { receipt: Parameters<typeof stateOf>[0] }) => <TonePill {...RECEIPT_STATUS[stateOf(receipt)]} />;
/** How much of an order has come, for the Inventory pages. */
export const ArrivedPill = ({ status }: { status: string }) => <Pill status={status} words={ARRIVED} />;
export const InvoiceStatusPill = ({ status }: { status: string }) => <Pill status={status} words={INVOICE_STATUS} />;
export const ContractStatusPill = ({ status }: { status: string }) => <Pill status={status} words={CONTRACT_STATUS} />;
export const SourcingStatusPill = ({ status }: { status: string }) => <Pill status={status} words={SOURCING_STATUS} />;
export const SupplierStatusPill = ({ status }: { status: string }) => <Pill status={status} words={SUPPLIER_STATUS} />;
/** A supplier's risk rating. Always says something, so a missing rating is never mistaken for a good one. */
export const RiskPill = ({ level }: { level: string | null }) => level ? <Pill status={level} words={RISK_WORDS} /> : <TonePill label="Risk not rated yet" tone="quiet" />;
export const DocumentStatusPill = ({ status }: { status: string }) => <Pill status={status} words={DOC_STATUS} />;
