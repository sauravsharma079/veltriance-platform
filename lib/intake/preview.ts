import type { Organization, User } from "@prisma/client";
import { branchesOf, branchKey } from "@/lib/approval-branches";
import { prisma } from "@/lib/prisma";
import { approvalRows, currentManager, nobodyCanApprove, NOBODY_ELSE, SOLE_ADMIN } from "@/lib/approval-matrix";
import { nextUp, onboardingPromise, onboardingStart } from "@/lib/intake/onboarding";
import type { Prepared } from "@/lib/intake/submission";
import { needsQuote } from "@/lib/part-quotes";
import { STAGE } from "@/lib/requisition-journey";
import { askedFor, peopleHere } from "@/lib/step-people";
import { MAIN } from "@/lib/supplier-sites";

export type Preview = {
  total: number; currency: string;
  /** What happens after they press submit, in order. */
  steps: { title: string; detail?: string }[];
  /** Things worth a second look first. */
  warnings: string[]; notes: string[];
  duplicate: { id: string; number: string } | null;
};

const nameOf = (x: { stepLabel: string | null; stepType: string }) => x.stepLabel || STAGE[x.stepType] || "Approval";
/** The approvals a request will go through, in words. */
export async function approvalWords(organizationId: string, rows: ReturnType<typeof approvalRows>, requester: { id: string; name: string }): Promise<Preview["steps"]> {
  const here = await peopleHere(organizationId), people = await prisma.user.findMany({ where: { organizationId, id: { in: rows.flatMap(x => (x.approverId ? [x.approverId] : [])) } }, select: { id: true, name: true } });
  const name = new Map(people.map(p => [p.id, p.name] as const));
  const steps: Preview["steps"] = [];
  for (const group of branchesOf(rows)) {
    const before = rows.find(x => x.sequence === group[0].sequence)!, beside = branchKey(before) !== branchKey(group[0]), asked = group.map(x => askedFor(x, here, requester, x.approverId ? name.get(x.approverId) : undefined)), who = [...new Set(asked.map(a => a.who))], why = [...new Set(asked.flatMap(a => (a.note ? [a.note] : [])))].join(" ");
    const all = group[0].approverMode === "ALL" && who.length > 1;
    const people = who.length < 2 ? who[0]?.replace(/^./, c => c.toUpperCase()) : `${who.slice(0, -1).join(", ")} ${all ? "and" : "or"} ${who[who.length - 1]}`;
    steps.push({ title: nameOf(group[0]), detail: [beside ? `${people}, at the same time as ${nameOf(before).replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())}` : people, why].filter(Boolean).join(". ") });
  }
  return steps;
}

/** What will really happen to this request, from the same decision that submitting it uses. */
export async function previewOf(org: Organization, profile: Pick<User, "id" | "name" | "managerId" | "role">, r: Prepared): Promise<Preview> {
  const { decision } = r.plan, rows = approvalRows(decision.steps, await currentManager(profile.managerId), profile.id), stuck = await nobodyCanApprove(org.id, profile.id, rows);
  const steps: Preview["steps"] = [], straight = decision.autoApproved;
  const chosen = r.lines.every(l => l.supplierId || l.newSupplier);
  const open = r.lines.filter(l => needsQuote({ supplierId: l.supplierId ?? l.newSupplier?.name, lineTotal: l.lineTotal })), part = decision.requireSourcing && !r.plan.quoteAll && open.length > 0 && open.length < r.lines.length;
  // Quotes and the supplier come first, so whoever approves it sees who it's from and what it really costs.
  if (decision.requireSourcing) steps.push({ title: "Suppliers quote", detail: `${part ? `On ${open.map(l => l.description).join(", ")}. ` : ""}Procurement picks the best offer` }, { title: "Onboarding, if they're new", detail: "Only if the supplier chosen isn't approved yet" });
  for (const s of r.newSuppliers) steps.push({ title: `Onboard ${s.name}`, detail: onboardingPromise(s.name, onboardingStart(org, !!s.email), straight) });
  for (const s of r.pending) steps.push({ title: `Finish onboarding ${s.name}`, detail: s.portalInvitedAt ? `They've already been invited. ${nextUp(straight)}` : onboardingPromise(s.name, onboardingStart(org, !!s.contactEmail), straight) });
  steps.push(...(await approvalWords(org.id, rows, profile)));
  if (straight) steps.push({ title: "Approved straight away", detail: "It's within your workspace's limit" });
  if (!decision.requireSourcing && r.unpriced) steps.push({ title: "Procurement confirms the price", detail: "Then they send the order" });
  else if (!decision.requireSourcing && !chosen) steps.push({ title: "Procurement picks a supplier", detail: "Then they send the order" });
  if (decision.requireContract) steps.push({ title: "Contract is signed", detail: r.plan.contractForServices ? "Because it's a large service. Procurement gets a draft to start from" : "A draft is started for Procurement once this is approved" });
  const to = decision.requireSourcing || !chosen ? [] : r.sites.map(s => `${s.supplier}, ${s.site === MAIN ? "main site" : s.site}`);
  steps.push({ title: part || to.length > 1 ? "Orders go to the supplier" : "Order goes to the supplier", detail: [to.length > 0 && `To ${to.join(" and ")}.`, !(decision.requireSourcing || r.unpriced || !chosen) && `Sent by ${to.length > 1 ? "themselves" : "itself"}, and you're told${to.length ? "." : ""}`].filter(Boolean).join(" ") || undefined });
  return {
    total: r.total, currency: r.data.currency, steps, warnings: [...(stuck ? [profile.role === "ADMIN" ? SOLE_ADMIN : NOBODY_ELSE] : []), ...r.similar.map(x => `${x.name} looks like ${x.onFile.join(" or ")}, who ${x.onFile.length > 1 ? "are" : "is"} already on file. Choose them instead if that's who you mean.`), ...r.plan.warnings, ...decision.flags.map(f => f.message)],
    notes: decision.notes.filter(n => /budget/i.test(n)),
    duplicate: r.duplicate && { id: r.duplicate.id, number: r.duplicate.requisitionNumber },
  };
}
