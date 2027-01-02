import { askedAt } from "@/lib/before-approval";
import type { JourneyItem } from "@/lib/requisition-journey";

// How long approvals take here, learned from this workspace's own past requests. Nothing is guessed: a step needs a few past
// decisions before anything is said about it.

const HOUR = 3_600_000, DAY = 24 * HOUR, ENOUGH = 3;
type Step = { sequence: number; stepType: string; stepLabel: string | null; status: string; decidedAt: Date | null };
export type Past = { submittedAt: Date | null; customFieldAnswers?: unknown; approvalSteps: Step[] };

export const timeKey = (s: { stepType: string; stepLabel?: string | null }) => `${s.stepType}|${(s.stepLabel ?? "").trim().toLowerCase()}`;
/** When the steps at a position opened: once everything before it was approved, or when the request went to its approvers. */
export function openedAt(r: Past, sequence: number): Date | null {
  const before = r.approvalSteps.filter(s => s.sequence < sequence && s.status === "APPROVED" && s.decidedAt).map(s => s.decidedAt!.getTime());
  return before.length ? new Date(Math.max(...before)) : askedAt(r);
}

/** Pure: the middle value of what each kind of step has taken. The middle, so one forgotten request doesn't skew it. */
export function usualTimes(past: Past[]): Map<string, number> {
  const all = new Map<string, number[]>();
  for (const r of past) for (const s of r.approvalSteps) {
    const from = openedAt(r, s.sequence);
    if (s.status !== "APPROVED" || !s.decidedAt || !from || s.decidedAt < from) continue;
    // A named step also counts towards its kind, except "people I choose", where the name is all that tells them apart.
    const keys = new Set([timeKey(s), ...(s.stepType === "CUSTOM" ? [] : [`${s.stepType}|`])]);
    for (const k of keys) all.set(k, [...(all.get(k) ?? []), s.decidedAt.getTime() - from.getTime()]);
  }
  return new Map([...all].filter(([, t]) => t.length >= ENOUGH).map(([k, t]) => { t.sort((a, b) => a - b); const m = t.length >> 1; return [k, t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2]; }));
}

export function spell(ms: number): string {
  if (ms < HOUR) return "under an hour";
  const n = ms < DAY ? Math.round(ms / HOUR) : Math.round(ms / DAY), unit = ms < DAY ? "hour" : "day";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** `brief` is for where there's little room: a step under way says how long it's been, and adds the usual time only when it's late. */
export type Note = { text: string; brief: string; slow: boolean };
export type Timing = {
  /** By step: what it took, has taken so far, or usually takes. */
  notes: Record<string, Note>;
  /** When it should be fully approved, only if every step left has a history and none is already late. */
  likely: Date | null;
};
export function timing(items: JourneyItem[], usual: Map<string, number>, now = new Date()): Timing {
  const notes: Timing["notes"] = {}, left = new Map<string, number>();
  let known = true, slow = false;
  for (const i of items) {
    if (!i.timed) continue;
    const [kind] = i.timed.key.split("|"), norm = usual.get(i.timed.key) ?? (kind === "CUSTOM" ? undefined : usual.get(`${kind}|`)), from = i.timed.from?.getTime();
    if (i.state === "done" || i.state === "stopped") { if (from && i.timed.to && i.timed.to.getTime() >= from) { const text = `took ${spell(i.timed.to.getTime() - from)}`; notes[i.key] = { text, brief: text, slow: false }; } continue; }
    const spent = i.state === "now" && from ? now.getTime() - from : 0, late = norm !== undefined && spent > Math.max(norm * 1.5, norm + DAY);
    const text = [i.state === "now" && from ? `${spell(spent)} so far` : "", norm !== undefined ? `usually ${spell(norm)}` : ""].filter(Boolean).join(", ");
    if (text) notes[i.key] = { text, brief: late ? text : text.split(", ")[0], slow: late };
    // Nobody can say how long quotes or a new supplier will take, so there's no date until the approvals have started.
    if (left.size === 0 && i.state !== "now") known = false;
    slow ||= late; known &&= norm !== undefined;
    left.set(i.stage ?? i.key, Math.max(left.get(i.stage ?? i.key) ?? 0, Math.max(0, (norm ?? 0) - spent)));
  }
  return { notes, likely: left.size > 0 && known && !slow ? new Date(now.getTime() + [...left.values()].reduce((a, b) => a + b, 0)) : null };
}
