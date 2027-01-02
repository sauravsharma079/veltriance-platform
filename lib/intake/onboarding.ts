import { prisma } from "@/lib/prisma";
import { wake } from "@/lib/agents/events";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { hasModule } from "@/lib/licensing";
import type { AgentAutonomy, LicenseModule } from "@prisma/client";

type Org = { licensedModules: LicenseModule[]; licenseExpiresAt: Date | null; agentAutonomy: AgentAutonomy };
export type Start = "sends-itself" | "waits-for-ok" | "needs-address" | "by-hand";

/** What follows once a new supplier is approved. */
export const nextUp = (straight: boolean) => `Once they're approved, ${straight ? "it's ordered" : "your request goes to its approvers"}.`;
/** How a new supplier's onboarding begins here: emailed at once, after a click from Procurement, or by Procurement themselves. */
export function onboardingStart(org: Org, hasEmail: boolean): Start {
  if (!hasModule(org, "SUPPLIER_RISK") || !hasModule(org, "AGENTS")) return hasEmail ? "by-hand" : "needs-address";
  if (!hasEmail) return "needs-address";
  return org.agentAutonomy === "SUGGEST" ? "waits-for-ok" : "sends-itself";
}

/** Whether a supplier who forgets is reminded without anyone clicking. */
export const remindsItself = (org: Org) => hasModule(org, "SUPPLIER_RISK") && hasModule(org, "AGENTS") && org.agentAutonomy !== "SUGGEST";

/** What the requester is told will happen, before they submit. */
export function onboardingPromise(name: string, start: Start, /** Nobody has to approve the request itself. */ straight = false): string {
  const first = { "sends-itself": `${name} is new, so they're emailed their onboarding link as soon as you submit.`, "waits-for-ok": `${name} is new, so their onboarding starts when you submit. Procurement sends the invitation.`, "needs-address": `${name} is new. Procurement is asked to get their contact details and onboard them.`, "by-hand": `${name} is new. Procurement is asked to onboard them.` }[start];
  return `${first} ${nextUp(straight)}`;
}

/**
 * A request has been submitted for a supplier who isn't onboarded. Their onboarding starts now, and the request
 * goes to its approvers once it's done. Procurement is told once for each supplier, however many requests name them.
 */
export async function startSupplierOnboarding(opts: { requisitionId: string; organizationId: string; origin?: string }): Promise<void> {
  const req = await prisma.requisition.findFirst({
    where: { id: opts.requisitionId, organizationId: opts.organizationId },
    select: { id: true, requisitionNumber: true, title: true, requestor: { select: { name: true } }, organization: true, lineItems: { select: { supplier: { select: { id: true, name: true, status: true, contactEmail: true, portalInvitedAt: true, _count: { select: { requisitionLines: { where: { requisition: { id: { not: opts.requisitionId }, submittedAt: { not: null } } } } } } } } } } },
  });
  if (!req) return;
  const waiting = [...new Map(req.lineItems.flatMap(l => (l.supplier?.status === "PENDING_APPROVAL" ? [[l.supplier.id, l.supplier] as const] : []))).values()];
  for (const s of waiting) {
    if (s.portalInvitedAt) continue; // already under way
    if (s.contactEmail) wake(opts.organizationId, "supplier-invitations", { supplierId: s.id });
    if (s._count.requisitionLines > 0) continue; // an earlier request already told them
    await tellProcurement({ organizationId: opts.organizationId, org: req.organization, supplier: s, origin: opts.origin, why: `${req.requestor.name} wants to buy from ${s.name}, who isn't an approved supplier yet (${req.requisitionNumber}, ${req.title}).`, after: "The request goes to its approvers as soon as you do." });
  }
}

/** Someone outside Procurement asked for a supplier on their own, without a request. Starts onboarding and tells Procurement. */
export async function supplierAskedFor(opts: { org: Org & { id: string; name: string }; supplier: { id: string; name: string; contactEmail: string | null; businessJustification: string | null }; asker: string; origin?: string }): Promise<void> {
  const { org, supplier: s } = opts;
  if (s.contactEmail) wake(org.id, "supplier-invitations", { supplierId: s.id });
  await tellProcurement({ organizationId: org.id, org, supplier: s, origin: opts.origin, why: `${opts.asker} asked for ${s.name} to be added as a supplier.${s.businessJustification ? `\n\nWhy: ${s.businessJustification}` : ""}`, after: `${opts.asker} is told when you decide.` });
}

async function tellProcurement(o: { organizationId: string; org: Org & { name: string }; supplier: { id: string; name: string; contactEmail: string | null }; origin?: string; why: string; after: string }): Promise<void> {
  const { supplier: s } = o, risk = hasModule(o.org, "SUPPLIER_RISK"), start = onboardingStart(o.org, !!s.contactEmail), base = publicBaseUrl(o.origin);
  const next = {
    "sends-itself": `They're being emailed their onboarding link at ${s.contactEmail}. You'll hear from us when they've filled in their details and are ready for your review.`,
    "waits-for-ok": `Their invitation is ready to go to ${s.contactEmail}. Check the address and send it with one click:\n${base}/agents`,
    "needs-address": `There's no email address for them yet. Add one on their page${risk ? ", and they can be invited to fill in their details" : " and approve them when you have what you need"}.`,
    "by-hand": risk ? `Open their page to send them their onboarding link.` : `Open their page to check their details and approve them.`,
  }[start];
  const team = await prisma.user.findMany({ where: { organizationId: o.organizationId, role: { in: ["PROCUREMENT", "ADMIN"] }, authId: { not: null }, NOT: { authId: { startsWith: "pending_" } } }, select: { name: true, email: true, role: true } });
  const buyers = team.filter(u => u.role === "PROCUREMENT");
  await Promise.all((buyers.length ? buyers : team).map(u => sendEmail({ to: u.email, subject: `New supplier needed: ${s.name}`, text: `Hello ${u.name},\n\n${o.why}\n\n${next}\n\nSupplier page:\n${base}/suppliers/${s.id}\n\nNothing can be ordered from them until you approve them. ${o.after}\n\n${o.org.name}` }).catch(() => {})));
}
