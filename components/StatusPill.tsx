import { REQUISITION_STATUS, type Tone } from "@/lib/requisition-status";

const TONE: Record<Tone, string> = {
  waiting: "bg-amber-100 text-amber-900", good: "bg-emerald-100 text-emerald-900", bad: "bg-red-100 text-red-800", quiet: "bg-gray-200 text-gray-700",
};

export function RequisitionStatusPill({ status }: { status: string }) {
  const s = REQUISITION_STATUS[status] ?? { label: status.replace(/_/g, " ").toLowerCase(), tone: "quiet" as const };
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[s.tone]}`}>{s.label}</span>;
}
