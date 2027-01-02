export type Tone = "waiting" | "good" | "bad" | "quiet";

/** One name for each status, used everywhere a request is shown. */
export const REQUISITION_STATUS: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "quiet" },
  SUBMITTED: { label: "In approval", tone: "waiting" },
  /** Not stored: a submitted request whose quotes or supplier come first. See statusOf in lib/before-approval.ts. */
  SETTING_UP: { label: "Before approval", tone: "waiting" },
  MANAGER_APPROVAL: { label: "With manager", tone: "waiting" },
  DIRECTOR_APPROVAL: { label: "With director", tone: "waiting" },
  PROCUREMENT_REVIEW: { label: "With Procurement", tone: "waiting" },
  FINANCE_APPROVAL: { label: "With Finance", tone: "waiting" },
  APPROVED: { label: "Approved", tone: "good" },
  PO_CREATED: { label: "Ordered", tone: "good" },
  REJECTED: { label: "Not approved", tone: "bad" },
  CANCELLED: { label: "Cancelled", tone: "quiet" },
};
export const IN_APPROVAL = ["SUBMITTED", "MANAGER_APPROVAL", "DIRECTOR_APPROVAL", "PROCUREMENT_REVIEW", "FINANCE_APPROVAL"] as const;
