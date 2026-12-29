import type { Tone } from "@/lib/requisition-status";

export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "To send", tone: "waiting" },
  SENT: { label: "Sent", tone: "waiting" },
  ACKNOWLEDGED: { label: "Confirmed", tone: "good" },
  PARTIALLY_RECEIVED: { label: "Part delivered", tone: "waiting" },
  RECEIVED: { label: "Delivered", tone: "good" },
  CLOSED: { label: "Closed", tone: "quiet" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
};
export const INVOICE_WORDS: Record<string, string> = { RECEIVED: "Being checked", MATCHED: "Matches, needs approval", EXCEPTION: "Doesn't match", APPROVED: "Approved for payment", REJECTED: "Rejected", PAID: "Paid" };
/** Orders the supplier has and that can still be changed or received. */
export const LIVE_ORDER = ["SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"];
