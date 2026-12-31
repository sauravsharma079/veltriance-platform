import { ago, day, money } from "@/lib/format";
import type { JourneyItem } from "@/lib/requisition-journey";
import type { Tone } from "@/lib/requisition-status";

// What a contract says about itself, and what it still needs. No database, so the page, the API and tests share it.

export const CONTRACT_STATUS: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "quiet" },
  NEGOTIATION: { label: "With the supplier", tone: "waiting" },
  PENDING_APPROVAL: { label: "In approval", tone: "waiting" },
  PENDING_SIGNATURE: { label: "Out for signature", tone: "waiting" },
  ACTIVE: { label: "In force", tone: "good" },
  EXPIRED: { label: "Ended", tone: "quiet" },
  TERMINATED: { label: "Terminated", tone: "bad" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
};
export const CONTRACT_TYPE_OPTIONS = [
  ["MSA", "Master services agreement"], ["NDA", "Non-disclosure agreement"], ["SOW", "Statement of work"],
  ["PURCHASE_AGREEMENT", "Purchase agreement"], ["SLA", "Service level agreement"], ["OTHER", "Other"],
] as const;
export const contractType = (t: string) => CONTRACT_TYPE_OPTIONS.find(([k]) => k === t)?.[1] ?? "Contract";
export const MIN_TEXT = 50;
const DAY = 86_400_000;

type Signer = { party: string; name: string; status: string };
type Supplier = { name: string; status: string } | null;

/** What stops a contract being put to an approver. Each one would otherwise stop the approver instead. */
export function beforeApproval(c: { type: string; supplier: Supplier; signatories: { party: string }[] }, text: string): { key: "text" | "supplier" | "theirs" | "ours" | "ready"; done: boolean; text: string }[] {
  const has = (p: string) => c.signatories.some(s => s.party === p), s = c.supplier;
  // A confidentiality agreement is normally signed before a supplier is set up.
  const shut = s && (s.status === "BLOCKED" || s.status === "INACTIVE"), waiting = s && !shut && s.status !== "ACTIVE" && c.type !== "NDA";
  return [
    { key: "text", done: text.trim().length >= MIN_TEXT, text: text.trim().length >= MIN_TEXT ? "The text is written" : "Write the text" },
    { key: "supplier", done: !!s, text: s ? `${s.name} is the supplier` : "Choose the supplier" },
    ...(shut ? [{ key: "ready" as const, done: false, text: `${s.name} is ${s.status === "BLOCKED" ? "blocked" : "no longer used"}, so nothing can be signed with them` }]
      : waiting ? [{ key: "ready" as const, done: false, text: `${s.name} has to finish onboarding and be approved as a supplier first` }] : []),
    { key: "theirs", done: has("SUPPLIER"), text: has("SUPPLIER") ? "Someone signs for the supplier" : "Add who signs for the supplier" },
    { key: "ours", done: has("BUYER"), text: has("BUYER") ? "Someone signs for you" : "Add who signs for you" },
  ];
}
/** The supplier can be shown a draft before all of that is settled. */
export const beforeSharing = (list: ReturnType<typeof beforeApproval>) => list.filter(i => i.key === "text" || i.key === "theirs");

/** Gaps left for someone to fill in, such as [SUPPLIER LEGAL ADDRESS]. */
export const gapsIn = (text: string) => [...new Set(text.match(/\[[A-Z][A-Z0-9 _/&'-]{2,60}\]/g) ?? [])];

/** The last day to say you're leaving, and whether that's close enough to bring up. */
export function ending(c: { status: string; endDate: Date | null; noticeDays: number }, now = new Date()) {
  if (c.status !== "ACTIVE" || !c.endDate) return null;
  const daysLeft = Math.ceil((c.endDate.getTime() - now.getTime()) / DAY), noticeBy = new Date(c.endDate.getTime() - c.noticeDays * DAY);
  return { daysLeft, noticeBy, noticePassed: noticeBy.getTime() < now.getTime(), soon: daysLeft <= c.noticeDays + 30 };
}

type View = {
  status: string; createdAt: Date; endDate: Date | null; noticeDays: number; autoRenew: boolean; approvedAt: Date | null; publishedAt: Date | null; terminatedAt: Date | null;
  owner: { name: string }; supplier: Supplier; signatories: Signer[];
  /** Newest first. */
  versions: { source: string; createdByName: string | null }[];
  approvedBy?: string | null; approver?: string | null;
};
const who = (c: View) => c.supplier?.name ?? "the supplier";
const signed = (c: View) => c.signatories.filter(s => s.status === "SIGNED").length;
/** The supplier sent the newest text, so it's for us to answer. */
export const ourTurn = (c: { status: string; versions: { source: string }[] }) => c.status === "NEGOTIATION" && c.versions[0]?.source === "SUPPLIER";

export function contractHeadline(c: View, now = new Date()): string {
  switch (c.status) {
    case "DRAFT": return c.supplier ? `Being written for ${c.supplier.name}` : "Being written";
    case "NEGOTIATION": return ourTurn(c) ? `${c.versions[0].createdByName ?? who(c)} sent changes to look at` : `${who(c)} is reading it`;
    case "PENDING_APPROVAL": return `Waiting for ${c.approver ?? "someone"} to approve it`;
    case "PENDING_SIGNATURE": return `${signed(c)} of ${c.signatories.length} have signed`;
    case "ACTIVE": { const e = ending(c, now); if (!e) return "Signed by everyone, with no end date"; return c.autoRenew ? `Renews after ${day(c.endDate!)}` : e.daysLeft < 0 ? `Ended on ${day(c.endDate!)}` : `Runs until ${day(c.endDate!)}`; }
    case "EXPIRED": return c.endDate ? `Ended on ${day(c.endDate)}` : "Ended";
    case "TERMINATED": return c.terminatedAt ? `Terminated on ${day(c.terminatedAt)}` : "Terminated";
    case "CANCELLED": return "Cancelled before it was signed";
    default: return "";
  }
}

export function contractJourney(c: View, now = new Date()): JourneyItem[] {
  const at = ["DRAFT", "NEGOTIATION", "PENDING_APPROVAL", "PENDING_SIGNATURE", "ACTIVE"].indexOf(c.status), over = c.status === "EXPIRED" || c.status === "TERMINATED";
  const out: JourneyItem[] = [{ key: "made", state: "done", title: "Started", detail: `${c.owner.name}, ${ago(c.createdAt, now)}` }];
  if (c.status === "CANCELLED") return [...out, { key: "cancelled", state: "stopped", title: "Cancelled" }];
  if (c.status === "DRAFT") out.push({ key: "write", state: "now", title: "Write the text", detail: `Version ${c.versions.length}` });
  // Sharing a draft is a choice, so it's only shown as done where the supplier is known to have answered.
  const answered = c.versions.some(v => v.source === "SUPPLIER");
  if (at === 0 || at === 1) out.push({ key: "talk", state: at === 1 ? "now" : "next", title: "Agree it with the supplier", detail: at === 1 ? (ourTurn(c) ? "They sent changes" : "They have it") : "If you want them to see it first" });
  else if (answered) out.push({ key: "talk", state: "done", title: "Agreed with the supplier" });
  const approved = at > 2 || over;
  out.push({ key: "approve", title: approved ? "Approved" : "Approval", state: approved ? "done" : at === 2 ? "now" : "next", detail: approved ? [c.approvedBy, c.approvedAt && ago(c.approvedAt, now)].filter(Boolean).join(", ") || undefined : at === 2 ? `Waiting for ${c.approver ?? "someone"}` : undefined });
  const allSigned = at > 3 || over;
  out.push({ key: "sign", title: allSigned ? "Signed by everyone" : "Signatures", state: allSigned ? "done" : at === 3 ? "now" : "next", detail: allSigned ? (c.publishedAt ? ago(c.publishedAt, now) : undefined) : at === 3 ? `${signed(c)} of ${c.signatories.length} signed` : undefined });
  if (c.status === "TERMINATED") out.push({ key: "end", state: "stopped", title: "Terminated", detail: c.terminatedAt ? ago(c.terminatedAt, now) : undefined });
  else if (c.status === "EXPIRED") out.push({ key: "end", state: "done", title: "Ended", detail: c.endDate ? day(c.endDate) : undefined });
  else out.push({ key: "end", state: at === 4 ? "now" : "next", title: "In force", detail: at === 4 && c.endDate ? `${c.autoRenew ? "Renews" : "Ends"} ${day(c.endDate)}` : undefined });
  return out;
}

/** What someone should know before they approve it. */
export function approvalFacts(c: { type: string; value: unknown; currency: string; startDate: Date | null; endDate: Date | null; autoRenew: boolean; noticeDays: number; supplier: { name: string; status: string; riskLevel?: string | null } | null; versions: { source: string }[] }, text: string): { text: string; warn: boolean }[] {
  const gaps = gapsIn(text), risk = c.supplier?.riskLevel, from = c.versions.findIndex(v => v.source === "SUPPLIER");
  return [
    c.value != null ? { text: `Worth ${money(Number(c.value), c.currency)}`, warn: false } : { text: "No value has been entered", warn: c.type !== "NDA" },
    c.endDate ? { text: `Runs ${c.startDate ? `from ${day(c.startDate)} ` : ""}until ${day(c.endDate)}`, warn: false } : { text: "Has no end date", warn: true },
    ...(c.autoRenew ? [{ text: `Renews by itself unless someone gives ${c.noticeDays} days' notice`, warn: true }] : []),
    ...(c.supplier ? [risk === "HIGH" || risk === "CRITICAL" ? { text: `${c.supplier.name} is rated ${risk.toLowerCase()} risk`, warn: true } : { text: c.supplier.status === "ACTIVE" ? `${c.supplier.name} is an approved supplier` : `${c.supplier.name} is still being onboarded`, warn: c.supplier.status !== "ACTIVE" }] : []),
    ...(from === 0 ? [{ text: "The latest wording came from the supplier", warn: true }] : from > 0 ? [{ text: "The supplier suggested changes along the way", warn: false }] : []),
    ...(gaps.length ? [{ text: `The text still has gaps to fill in: ${gaps.slice(0, 4).join(", ")}${gaps.length > 4 ? ` and ${gaps.length - 4} more` : ""}`, warn: true }] : []),
  ];
}
