import { day } from "@/lib/format";
import type { Tone } from "@/lib/requisition-status";

// What someone has to do about a supplier, in the order it matters. The supplier list leads with this.

const DAY = 864e5;
export const SOON = { document: 30, contract: 60 };
export type Facts = {
  status: string; portalInvitedAt: Date | null; portalSubmittedAt: Date | null; nextReassessmentDue: Date | null;
  findings: { dueDate: Date | null }[];
  /** The newest of each kind, so one that's been replaced says nothing. */
  documents: { label: string; expires: Date }[];
  contracts: { endDate: Date; autoRenew: boolean }[];
};
export type Next = { text: string; tone: Tone; /** Someone here has to act. */ act: boolean };

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Pure: everything there is to do, most pressing first. Always at least one line. */
export function nextFor(f: Facts, onboarding: boolean, now = new Date()): Next[] {
  if (f.status === "BLOCKED") return [{ text: "Blocked, so nobody can order", tone: "bad", act: false }];
  if (f.status === "INACTIVE") return [{ text: "Not in use", tone: "quiet", act: false }];
  const out: Next[] = [], add = (text: string, tone: Tone) => out.push({ text, tone, act: true });
  if (f.status === "PENDING_APPROVAL") {
    if (!onboarding || f.portalSubmittedAt) add("Ready for a decision", "waiting");
    else if (f.portalInvitedAt) out.push({ text: "Waiting for their details", tone: "quiet", act: false });
    else add("Send them the onboarding link", "waiting");
  }
  const overdue = f.findings.filter(x => x.dueDate && x.dueDate < now).length, rest = f.findings.length - overdue;
  if (overdue) add(`${many(overdue, "problem")} past the date to fix ${overdue === 1 ? "it" : "them"}`, "bad");
  for (const d of [...f.documents].sort((a, b) => a.expires.getTime() - b.expires.getTime())) {
    if (d.expires < now) add(`${d.label} expired ${day(d.expires)}`, "bad"); else if (d.expires.getTime() - now.getTime() < SOON.document * DAY) add(`${d.label} expires ${day(d.expires)}`, "waiting");
  }
  if (rest) add(`${many(rest, "problem")} to fix`, "waiting");
  for (const c of [...f.contracts].sort((a, b) => a.endDate.getTime() - b.endDate.getTime())) if (c.endDate >= now && c.endDate.getTime() - now.getTime() < SOON.contract * DAY) add(`Contract ${c.autoRenew ? "renews" : "ends"} ${day(c.endDate)}`, "waiting");
  if (f.status === "ACTIVE" && f.nextReassessmentDue && f.nextReassessmentDue < now) add("Risk review is due", "waiting");
  const rank = { bad: 0, waiting: 1, good: 2, quiet: 3 };
  out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  return out.length ? out : [{ text: "Nothing to do", tone: "good", act: false }];
}
