import { firstOf, settingUp, withApprovers } from "@/lib/before-approval";
import { ago } from "@/lib/format";
import type { JourneyItem } from "@/lib/requisition-journey";
import type { Tone } from "@/lib/requisition-status";

// What a request for quotes says about itself. No database, so pages, the browser and tests can share it.

export const SOURCING_STATUS: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Being prepared", tone: "quiet" },
  OPEN: { label: "Out for quotes", tone: "waiting" },
  EVALUATION: { label: "To decide", tone: "waiting" },
  AWARDED: { label: "Supplier chosen", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
};
export const EVENT_TYPE_OPTIONS = [["RFQ", "Prices for set items"], ["RFP", "Proposals"], ["RFI", "Information only"]] as const;
export const eventType = (t: string) => EVENT_TYPE_OPTIONS.find(([k]) => k === t)?.[1] ?? t;
export const MIN_AWARD_REASON = 10;
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export type RequestStage = "before" | "approvers" | "approved" | "over";
/** Where the request behind it is. Null for one that was approved before it went out for quotes. */
export const requestStage = (r: { status: string; customFieldAnswers?: unknown }): RequestStage | null => (!firstOf(r.customFieldAnswers) ? null : settingUp(r) ? "before" : withApprovers(r) ? "approvers" : r.status === "APPROVED" || r.status === "PO_CREATED" ? "approved" : "over");

type Invite = { id: string; name: string; status: string; invitedAt: Date | null; quoted: boolean };
export type EventView = {
  status: string; createdAt: Date; deadline: Date | null; owner: { name: string }; items: number; invites: Invite[];
  awardedInviteId: string | null; awardedAt: Date | null;
  request?: { id: string; requisitionNumber: string; /** Where it is, when its quotes came before its approval. */ stage?: RequestStage | null } | null; /** The supplier chosen still has to be approved. */ onboarding?: boolean;
  contract?: { id: string; contractNumber: string } | null; order?: { id: string; poNumber: string } | null;
};
const quotes = (e: EventView) => e.invites.filter(i => i.quoted).length;
export const winnerOf = (e: EventView) => e.invites.find(i => i.id === e.awardedInviteId)?.name ?? null;

/** Nobody quoted in time. A later deadline is the only useful way forward, so it opens the request again. */
export const canReopen = (e: { status: string }, quoteCount: number) => e.status === "EVALUATION" && quoteCount === 0;

/** What has to be there before suppliers are asked. */
export function beforeSending(e: { items: number; invites: unknown[]; deadline: Date | null }, now = new Date()): { key: "items" | "suppliers" | "deadline"; done: boolean; text: string }[] {
  const late = e.deadline && e.deadline.getTime() < now.getTime() + 5 * 60_000;
  return [
    { key: "items", done: e.items > 0, text: e.items > 0 ? `${n(e.items, "item")} to price` : "Add at least one item to price" },
    { key: "suppliers", done: e.invites.length > 0, text: e.invites.length > 0 ? `${n(e.invites.length, "supplier")} to ask` : "Choose who to ask" },
    { key: "deadline", done: !!e.deadline && !late, text: !e.deadline ? "Set when quotes are due" : late ? "The date quotes are due has passed. Set a later one" : "Due date set" },
  ];
}

export function sourcingHeadline(e: EventView): string {
  const got = quotes(e), left = e.invites.filter(i => !i.quoted && i.status !== "DECLINED").length;
  switch (e.status) {
    case "DRAFT": { const open = beforeSending(e).filter(c => !c.done).length; return open ? "Not sent yet" : `Ready to send to ${n(e.invites.length, "supplier")}`; }
    case "OPEN": return got === 0 ? `Waiting for ${n(left, "supplier")} to reply` : left === 0 ? "Everyone has replied" : `${got} of ${e.invites.length} have sent a quote`;
    case "EVALUATION": return got === 0 ? "No quotes came in" : got === 1 ? "One quote came in. Decide whether to take it" : `${got} quotes to choose from`;
    case "AWARDED": return `${winnerOf(e) ?? "A supplier"} was chosen`;
    case "CANCELLED": return "Cancelled";
    default: return "";
  }
}

export function sourcingJourney(e: EventView, now = new Date()): JourneyItem[] {
  const sentAt = e.invites.map(i => i.invitedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  const got = quotes(e), declined = e.invites.filter(i => i.status === "DECLINED").length;
  const out: JourneyItem[] = [{ key: "made", state: "done", title: "Started", detail: `${e.owner.name}, ${ago(e.createdAt, now)}` }];
  if (e.request) out.unshift({ key: "request", state: "done", title: e.request.requisitionNumber, detail: "The request behind it", href: `/requisitions/${e.request.id}` });
  const sent = !["DRAFT", "CANCELLED"].includes(e.status) || !!sentAt;
  if (sent) out.push({ key: "sent", state: "done", title: `Sent to ${n(e.invites.length, "supplier")}`, detail: sentAt ? ago(sentAt, now) : undefined });
  if (e.status === "CANCELLED") return [...out, { key: "cancelled", state: "stopped", title: "Cancelled" }];
  if (!sent) out.push({ key: "sent", state: "now", title: "Send to suppliers" });
  const heard = [n(got, "quote"), ...(declined ? [`${declined} declined`] : [])].join(", ");
  const closed = e.status === "EVALUATION" || e.status === "AWARDED";
  out.push({ key: "quotes", title: "Quotes", state: closed ? (got ? "done" : "stopped") : e.status === "OPEN" ? "now" : "next", detail: closed && !got ? `Nobody quoted in time${declined ? `, ${declined} declined` : ""}` : sent ? heard : undefined });
  out.push({ key: "choose", title: e.status === "AWARDED" ? `${winnerOf(e) ?? "Supplier"} chosen` : "Choose a supplier", state: e.status === "AWARDED" ? "done" : e.status === "EVALUATION" && got ? "now" : "next", detail: e.awardedAt && e.status === "AWARDED" ? ago(e.awardedAt, now) : undefined });
  const stage = e.request?.stage, won = e.status === "AWARDED";
  if (stage && won && stage === "before" && e.onboarding) out.push({ key: "onboard", state: "now", title: `Onboarding ${winnerOf(e) ?? "the supplier"}`, detail: "They're approved as a supplier first" });
  if (stage && stage !== "over") out.push({ key: "approval", title: "Approval of the request", state: stage === "approved" ? "done" : won && stage === "approvers" ? "now" : "next", href: `/requisitions/${e.request!.id}` });
  if (stage === "over" && won && !e.order) return [...out, { key: "over", state: "stopped", title: "The request isn't going ahead" }];
  if (e.contract) out.push({ key: "contract", state: "done", title: e.contract.contractNumber, detail: "Contract", href: `/contracts/${e.contract.id}` });
  if (e.order) out.push({ key: "order", state: "done", title: e.order.poNumber, detail: "Order", href: `/purchase-orders/${e.order.id}` });
  if (!e.contract && !e.order) out.push({ key: "next", state: won && (!stage || stage === "approved") ? "now" : "next", title: "Contract or order" });
  return out;
}
