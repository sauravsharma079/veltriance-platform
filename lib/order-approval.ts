import { IN_APPROVAL } from "@/lib/requisition-status";

// Whether an unsent order may go out. No database, so pages can use it too.

/** Kept beside the answers on the request behind an order Procurement wrote directly. Never shown. */
export const DIRECT_ORDER = "_directOrder";
export const isDirect = (answers: unknown): boolean => !!(answers as Record<string, unknown> | null | undefined)?.[DIRECT_ORDER];

/** given: it can be sent. needed: nobody has been asked. waiting: they have. refused: they said no, or it was withdrawn. */
export type OrderApproval = "given" | "needed" | "waiting" | "refused";
export function approvalOf(request: { status: string } | null | undefined): OrderApproval {
  if (!request) return "needed";
  if (request.status === "APPROVED" || request.status === "PO_CREATED") return "given";
  return (IN_APPROVAL as readonly string[]).includes(request.status) ? "waiting" : "refused";
}
export function sendBlocker(request: { status: string; requisitionNumber: string } | null | undefined): string | null {
  switch (approvalOf(request)) {
    case "needed": return "Nobody has approved this order yet. Open it and ask for approval first";
    case "waiting": return `This order is waiting for approval in ${request!.requisitionNumber}. It can go out once that's approved`;
    case "refused": return `${request!.requisitionNumber} wasn't approved, so this order can't be sent`;
    default: return null;
  }
}
