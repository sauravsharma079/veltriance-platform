import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendVendorPortalInvite } from "@/lib/vendor-portal";
import { defineTool, type AgentDef, type Planned } from "@/lib/agents/runtime";

const AGENT_NAME = "Supplier Invitations";
export const REMIND_EVERY_DAYS = 4;   // never nudge a supplier more often than this
export const MAX_REMINDERS = 4;       // after this, stop and leave it to a person
const ASK_AGAIN_DAYS = 14;            // someone said no: don't put the same question to them every morning
const DAY = 86_400_000;
const daysAgo = (d: Date | null, now = new Date()) => (d ? Math.floor((now.getTime() - d.getTime()) / DAY) : null);

type Supplier = { contactEmail: string | null; portalInvitedAt: Date | null; portalSubmittedAt: Date | null; onboardingReminders: number; lastOnboardingReminderAt: Date | null; requestStatuses: string[] };
/** Pure. What a supplier in onboarding should be sent, if anything. */
export function linkFor(s: Supplier, now = new Date()): "invitation" | "reminder" | null {
  if (!s.contactEmail || s.portalSubmittedAt) return null;
  if (s.portalInvitedAt) return s.onboardingReminders < MAX_REMINDERS && (daysAgo(s.lastOnboardingReminderAt ?? s.portalInvitedAt, now) ?? 99) >= REMIND_EVERY_DAYS ? "reminder" : null;
  // Someone asked for only in requests that went nowhere isn't needed, so they're not bothered.
  return s.requestStatuses.length > 0 && s.requestStatuses.every(x => ["DRAFT", "REJECTED", "CANCELLED"].includes(x)) ? null : "invitation";
}

export const sendLink = defineTool({
  name: "send_vendor_onboarding_link",
  description: "Sends a vendor their personal onboarding link by email — an invitation the first time, a reminder after that. The email itself lists exactly what is still missing, so keep the optional note to one friendly sentence.",
  risk: "write",
  input: z.object({ supplierId: z.string().min(1), note: z.string().max(300).optional() }),
  execInput: z.object({ supplierId: z.string().min(1), note: z.string().max(300).optional(), supplierName: z.string().optional() }),
  // Attach the name so the person approving sees who this is for, not an ID.
  async prepare(ctx, input) {
    const s = await prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: ctx.organizationId }, select: { name: true } });
    if (!s) throw new Error("Supplier not found");
    return { ...input, supplierName: s.name };
  },
  async stillNeeded(ctx, input) {
    const s = await prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: ctx.organizationId }, select: { status: true, portalSubmittedAt: true, portalInvitedAt: true, lastOnboardingReminderAt: true } });
    // Someone may have sent it from the supplier's page meanwhile.
    return !!s && s.status === "PENDING_APPROVAL" && !s.portalSubmittedAt && (daysAgo(s.lastOnboardingReminderAt ?? s.portalInvitedAt) ?? 99) >= REMIND_EVERY_DAYS;
  },
  async run(ctx, input) {
    // The real limits live here, whoever asks.
    const s = await prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: ctx.organizationId }, include: { organization: { select: { name: true } } } });
    if (!s) throw new Error("Supplier not found");
    if (s.status !== "PENDING_APPROVAL") throw new Error(`${s.name} isn't awaiting onboarding`);
    if (!s.contactEmail) throw new Error(`${s.name} has no contact email on file`);
    if (s.portalSubmittedAt) throw new Error(`${s.name} has already submitted — no reminder needed`);
    if (s.portalInvitedAt) {
      if (s.onboardingReminders >= MAX_REMINDERS) throw new Error(`${s.name} has already had ${MAX_REMINDERS} reminders — a person should follow up`);
      const since = daysAgo(s.lastOnboardingReminderAt ?? s.portalInvitedAt) ?? 99;
      if (since < REMIND_EVERY_DAYS) throw new Error(`${s.name} was contacted ${since} day(s) ago — too soon to remind`);
    }
    const invite = await sendVendorPortalInvite({ supplierId: s.id, orgName: s.organization.name, requestedBy: AGENT_NAME, note: input.note });
    // An undelivered email must not pass silently.
    if (!invite.emailed) throw new Error(`The email to ${s.name} could not be delivered (${invite.emailNote ?? "unknown reason"}). A person should check the address on the supplier page and send it again.`);
    return { supplier: s.name, sent: s.portalInvitedAt ? "reminder" : "invitation", stillMissing: invite.missing.length };
  },
});

export const supplierInvitations: AgentDef = {
  key: "supplier-invitations",
  title: "Supplier Invitations",
  description: `Starts a new supplier's onboarding as soon as someone asks to buy from them: emails their personal link, then a reminder every ${REMIND_EVERY_DAYS} days until they've finished. After ${MAX_REMINDERS} reminders it leaves them to you.`,
  module: "SUPPLIER_RISK", stage: "supplier", starts: "When a request names a new supplier, and every day",
  schedule: "daily", maxSteps: 1, instructions: "", kickoff: () => "",
  async plan(ctx, input) {
    const only = typeof input?.supplierId === "string" ? input.supplierId : undefined, now = new Date();
    const [suppliers, earlier] = await Promise.all([
      prisma.supplier.findMany({ where: { organizationId: ctx.organizationId, status: "PENDING_APPROVAL", portalSubmittedAt: null, ...(only && { id: only }) }, orderBy: { createdAt: "asc" }, take: 500, select: { id: true, name: true, contactEmail: true, portalInvitedAt: true, portalSubmittedAt: true, onboardingReminders: true, lastOnboardingReminderAt: true, requisitionLines: { select: { requisition: { select: { status: true } } } } } }),
      prisma.agentAction.findMany({ where: { organizationId: ctx.organizationId, tool: "send_vendor_onboarding_link", OR: [{ status: "PENDING" }, { status: "REJECTED", decidedById: { not: null }, decidedAt: { gte: new Date(now.getTime() - ASK_AGAIN_DAYS * DAY) } }] }, select: { input: true } }),
    ]);
    const settled = new Set(earlier.map(a => (a.input as { supplierId?: string }).supplierId));
    const actions: Planned[] = [], stuck: string[] = [];
    for (const { requisitionLines, ...s } of suppliers) {
      if (settled.has(s.id)) continue;
      const kind = linkFor({ ...s, requestStatuses: requisitionLines.map(l => l.requisition.status) }, now);
      if (kind) actions.push({ tool: "send_vendor_onboarding_link", input: { supplierId: s.id }, why: kind === "invitation" ? `${s.name} is new and hasn't been invited yet` : `${s.name} hasn't finished onboarding, ${daysAgo(s.lastOnboardingReminderAt ?? s.portalInvitedAt, now)} days after we last wrote` });
      else if (!s.contactEmail) stuck.push(`${s.name} has no email address`);
      else if (s.portalInvitedAt && s.onboardingReminders >= MAX_REMINDERS) stuck.push(`${s.name} hasn't answered ${MAX_REMINDERS} reminders`);
    }
    const say = [actions.length ? `${actions.map(a => a.why).join("; ")}.` : "Nobody needs an invitation or a reminder today.", stuck.length ? `Needs you: ${stuck.join("; ")}.` : ""];
    return { actions, summary: say.filter(Boolean).join(" ") };
  },
  tools: [sendLink],
};
