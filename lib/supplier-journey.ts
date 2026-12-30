import { ago, day } from "@/lib/format";
import type { JourneyItem } from "@/lib/requisition-journey";

type S = { status: string; createdAt: Date; contactEmail: string | null; portalInvitedAt: Date | null; portalSubmittedAt: Date | null; onboardingReminders: number; approvedAt: Date | null; requestedBy: { name: string } | null; sanctionsConfirmed: boolean };
type State = { onboarding: boolean; missing: number; toCheck: number; manage: boolean; reason?: string | null; own?: "bank" | "email" | null };
const things = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;

/** One sentence: where this supplier stands and whose turn it is. */
export function supplierHeadline(s: S, x: State): string {
  const why = x.reason ? `: ${x.reason}` : "";
  if (s.status === "ACTIVE") return "Approved. You can order from them.";
  if (s.status === "BLOCKED") return s.sanctionsConfirmed ? "Blocked because of a confirmed sanctions match. Nobody can order from them." : `Blocked. Nobody can order from them${why}`;
  if (s.status === "INACTIVE") return `Not in use, so they can't be ordered from${why}`;
  if (x.own && x.missing === 0) return `Waiting for a colleague to approve them, because you ${x.own === "bank" ? "entered their bank details" : "changed their contact email"}.`;
  if (!x.onboarding) return x.manage ? "Waiting for your decision." : "Waiting for Procurement to approve them.";
  if (x.missing === 0) return x.manage ? "Everything is in. Ready for your decision." : "Everything is in. Waiting for Procurement to decide.";
  if (s.portalSubmittedAt) return `They've finished their part, but ${things(x.missing)} ${x.missing === 1 ? "is" : "are"} still missing.`;
  if (s.portalInvitedAt) return `Waiting for them to send ${things(x.missing)}.`;
  return s.contactEmail ? "They haven't been invited to onboard yet." : "Add a contact email so they can be invited to onboard.";
}

/** From being added to being approved. */
export function supplierJourney(s: S, x: State, now = new Date()): JourneyItem[] {
  const out: JourneyItem[] = [{ key: "added", state: "done", title: "Added", detail: `${s.requestedBy ? `${s.requestedBy.name}, ` : ""}${ago(s.createdAt, now)}` }];
  const pending = s.status === "PENDING_APPROVAL", ready = x.missing === 0;
  if (pending && x.onboarding) {
    out.push({ key: "invited", state: s.portalInvitedAt || ready ? "done" : "now", title: "Invited", detail: s.portalInvitedAt ? `${ago(s.portalInvitedAt, now)}${s.onboardingReminders ? `, reminded ${s.onboardingReminders === 1 ? "once" : `${s.onboardingReminders} times`}` : ""}` : ready ? "Filled in by your team" : undefined });
    out.push({ key: "information", state: ready ? "done" : s.portalInvitedAt ? "now" : "next", title: "Information and documents", detail: ready ? (s.portalSubmittedAt ? `Sent ${ago(s.portalSubmittedAt, now)}` : undefined) : `${things(x.missing)} to come` });
  }
  if (pending) out.push({ key: "approved", state: !x.onboarding || ready ? "now" : "next", title: "Approval", detail: x.toCheck > 0 ? `${x.toCheck} document${x.toCheck === 1 ? "" : "s"} not checked yet` : "Procurement decides" });
  else if (s.approvedAt || s.status === "ACTIVE") out.push({ key: "approved", state: "done", title: "Approved", detail: s.approvedAt ? day(s.approvedAt) : undefined });
  if (s.status === "BLOCKED") out.push({ key: "blocked", state: "stopped", title: "Blocked", quote: x.reason ?? undefined });
  if (s.status === "INACTIVE") out.push({ key: "stopped", state: "stopped", title: s.approvedAt ? "No longer used" : "Not approved", quote: x.reason ?? undefined });
  return out;
}
