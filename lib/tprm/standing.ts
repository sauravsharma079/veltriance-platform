import { day } from "@/lib/format";
import type { Tone } from "@/lib/requisition-status";

// Where a supplier's assessment has got to, in words. No database.

export const DECISION_WORDS: Record<string, { label: string; tone: Tone }> = { ACCEPTED: { label: "Accepted", tone: "good" }, CONDITIONS: { label: "Accepted with conditions", tone: "waiting" }, DECLINED: { label: "Not accepted", tone: "bad" } };
type One = { status: string; dueDate: Date | null; createdById: string | null; decision: string | null; decidedAt: Date | null };
export type Standing = { key: "none" | "draft" | "review" | "sent" | "late" | "answered" | "decided"; text: string; tone: Tone };
export function standing(open: One | null | undefined, last: One | null | undefined, now = new Date()): Standing {
  if (open?.status === "SUBMITTED") return { key: "answered", text: "Answers to review", tone: "waiting" };
  if (open?.status === "SENT") return open.dueDate && open.dueDate < now ? { key: "late", text: `Answers were due ${day(open.dueDate)}`, tone: "bad" } : { key: "sent", text: `With the supplier${open.dueDate ? `, due ${day(open.dueDate)}` : ""}`, tone: "quiet" };
  if (open) return open.createdById ? { key: "draft", text: "Being prepared", tone: "waiting" } : { key: "review", text: "Review ready to send", tone: "waiting" };
  if (last?.decision) return { key: "decided", text: `${DECISION_WORDS[last.decision].label}${last.decidedAt ? `, ${day(last.decidedAt)}` : ""}`, tone: DECISION_WORDS[last.decision].tone };
  return { key: "none", text: "Not assessed yet", tone: "quiet" };
}

/** How worried to be, from how much harm they could do and how well it's under control. */
export function concern(exposure: string, rating: string): "fine" | "watch" | "act" {
  const n = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 } as Record<string, number>, sum = n[exposure] + n[rating];
  return n[rating] === 3 || sum >= 4 ? "act" : sum >= 2 && n[rating] >= 1 ? "watch" : "fine";
}
