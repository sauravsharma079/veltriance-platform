import type { Prisma } from "@prisma/client";
import { IN_APPROVAL } from "@/lib/requisition-status";

// Nobody is asked to approve a guess. A request first gets its quotes and an approved supplier, and only then goes to its
// approvers, who see who it's from and what it really costs. No database here, so pages and tests can use it too.

/** Kept beside the answers from the moment a request is submitted for as long as it lives. Never shown as an answer. */
export const FIRST = "_beforeApproval";
/** An approval as it was worked out on submitting, so the route can show what's coming. It's worked out again when it opens. */
export type PlannedStep = { title: string; who: string; seq: number; kind: string };
export type First = {
  state: "waiting" | "done";
  /** When it was sent to its approvers. Until then they haven't been asked. */ opened?: string;
  planned: PlannedStep[];
  /** How its suppliers stood when it was submitted. A rule about new suppliers still counts once they've been approved. */ choice: string[];
  /** The items a quote settled, which are ordered from that quote. */ quoted?: string[];
  /** What was asked for before the quote, and in which currency. */ asked?: number; askedIn?: string;
  /** Procurement called off the quotes, so it went on without them. */ calledOff?: boolean;
};

export const firstOf = (answers: unknown): First | null => {
  const f = (answers as Record<string, unknown> | null | undefined)?.[FIRST];
  return f && typeof f === "object" ? (f as First) : null;
};
type Seen = { status?: string; customFieldAnswers?: unknown };
/** Still getting its quotes or its supplier approved, so no approver has it yet. */
export const settingUp = (r: Seen): boolean => r.status === "SUBMITTED" && firstOf(r.customFieldAnswers)?.state === "waiting";
/** The status to show, which tells the two apart. */
export const statusOf = (r: { status: string; customFieldAnswers?: unknown }): string => (settingUp(r) ? "SETTING_UP" : r.status);
/** With its approvers now. */
export const withApprovers = (r: Seen): boolean => (IN_APPROVAL as readonly string[]).includes(r.status ?? "") && !settingUp(r);
/** When its approvers were first asked. Waiting is counted from here, not from the day it was submitted. */
export function askedAt(r: { submittedAt: Date | null; customFieldAnswers?: unknown }): Date | null {
  const at = firstOf(r.customFieldAnswers)?.opened;
  return at ? new Date(at) : r.submittedAt;
}

/** Whether there's anything to settle first: suppliers have to quote, or someone it's bought from isn't an approved supplier. */
export const needsSettling = (o: { requireSourcing: boolean; newSuppliers: number }): boolean => o.requireSourcing || o.newSuppliers > 0;

/** The same for finding them in the database. Every request with approvers has at least one step from the start. */
export const SETTING_UP = { status: "SUBMITTED", approvalSteps: { none: {} }, customFieldAnswers: { path: [FIRST, "state"], equals: "waiting" } } satisfies Prisma.RequisitionWhereInput;
export const WITH_APPROVERS = { OR: [{ status: { in: IN_APPROVAL.filter(s => s !== "SUBMITTED") } }, { status: "SUBMITTED", approvalSteps: { some: {} } }] } satisfies Prisma.RequisitionWhereInput;
