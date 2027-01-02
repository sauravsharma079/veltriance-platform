import { ApprovalStepType } from "@prisma/client";
import { codeString, plainLabel, type Codes } from "@/lib/account-codes";
import { RULE_MODULES } from "@/lib/approval-rule-schema";
import { REVIEWS, reviewsFor, type Used } from "@/lib/code-reviewers";
import type { ApprovalStepDef } from "@/lib/approval-matrix";
import { prisma } from "@/lib/prisma";
import { applies, codeValue, noFacts, type Facts } from "@/lib/rule-conditions";
import { NOT_DEACTIVATED } from "@/lib/user-status";

// What this workspace's rules say about one request: whether it may be sent, what the requester should be warned about,
// who is kept informed, and who reviews it because of the codes it's booked to.

export type Booked = { chartId: string | null | undefined; codes: unknown };
export type About = {
  requestorId: string; currency: string; category: string | null; department: string | null; costCenters: (string | null | undefined)[];
  /** "new:…" is someone who isn't on file yet. */ supplierIds: string[]; /** Some item has no supplier, because Procurement is to find one. */ unsourced?: boolean;
  kinds?: string[]; priority?: string | null; booked?: Booked[];
  /** How the suppliers stood when it was submitted, when that was earlier. */ choice?: string[];
};

/** Everything a rule can look at, read from the request. */
export async function factsOf(organizationId: string, a: About): Promise<Facts> {
  const onFile = a.supplierIds.filter(id => !id.startsWith("new:")), suppliers = onFile.length ? await prisma.supplier.findMany({ where: { organizationId, id: { in: onFile } }, select: { id: true, status: true, riskLevel: true } }) : [];
  const booked = (a.booked ?? []).filter(b => b.chartId), some = (v: (string | null | undefined)[]) => [...new Set(v.filter((x): x is string => !!x))];
  return {
    ...noFacts(), supplier: onFile, supplierRisk: some(suppliers.map(s => s.riskLevel)),
    supplierChoice: a.choice ?? some([a.unsourced && "FIND", a.supplierIds.some(id => id.startsWith("new:")) && "NEW", ...suppliers.map(s => (s.status === "PENDING_APPROVAL" ? "REVIEW" : "APPROVED"))].map(x => x || null)),
    chart: some(booked.map(b => b.chartId)), code: booked.flatMap(b => Object.entries((b.codes ?? {}) as Codes).filter(([, c]) => c).map(([p, c]) => codeValue(b.chartId!, p, c))),
    costCenter: some(a.costCenters), category: some([a.category]), department: some([a.department]), requester: [a.requestorId], kind: some(a.kinds ?? []), priority: some([a.priority]), currency: [a.currency],
    booked: booked.map(b => ({ chart: b.chartId!, codes: Object.entries((b.codes ?? {}) as Codes).filter(([, c]) => c).map(([p, c]) => codeValue(b.chartId!, p, c)) })),
  };
}

export type RuleAnswer = { blocked: string | null; warnings: string[]; watchers: { userId: string; why: string }[] };
/** Blockers, warnings and watchers. Unlike approval rules, every one that fits counts. */
export async function answerRules(organizationId: string, amount: number, facts: Facts, requestorId: string): Promise<RuleAnswer> {
  const rules = (await prisma.approvalRule.findMany({ where: { organizationId, active: true, kind: { in: ["BLOCK", "WARN", "WATCH"] }, module: { in: RULE_MODULES } }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] })).filter(r => applies(r, amount, facts));
  const of = (kind: string) => rules.filter(r => r.kind === kind), watch = of("WATCH");
  const members = watch.length ? await peopleIn(organizationId, { users: watch.flatMap(r => r.watcherUserIds), groups: watch.flatMap(r => r.watcherGroupIds) }) : null;
  const watchers = new Map<string, string>();
  for (const r of watch) for (const id of members!.of({ users: r.watcherUserIds, groups: r.watcherGroupIds })) if (id !== requestorId && !watchers.has(id)) watchers.set(id, r.name);
  return { blocked: of("BLOCK")[0] ? of("BLOCK").map(r => r.message || `This can't be submitted because of the rule "${r.name}"`).join(" ") : null, warnings: of("WARN").map(r => r.message || r.name), watchers: [...watchers].map(([userId, why]) => ({ userId, why })) };
}

/** The people behind names and approval groups, leaving out anyone who no longer has access. */
export async function peopleIn(organizationId: string, all: { users: string[]; groups: string[] }) {
  const groups = all.groups.length ? await prisma.approvalGroup.findMany({ where: { organizationId, id: { in: all.groups } }, select: { id: true, name: true, members: { select: { userId: true } } } }) : [];
  const ids = [...new Set([...all.users, ...groups.flatMap(g => g.members.map(m => m.userId))])];
  const here = new Set(ids.length ? (await prisma.user.findMany({ where: { organizationId, id: { in: ids }, ...NOT_DEACTIVATED }, select: { id: true } })).map(u => u.id) : []);
  return {
    of: (n: { users: string[]; groups: string[] }) => [...new Set([...n.users, ...groups.filter(g => n.groups.includes(g.id)).flatMap(g => g.members.map(m => m.userId))])].filter(id => here.has(id)),
    groupName: (id: string) => groups.find(g => g.id === id)?.name ?? null,
  };
}

/** The reviewers named on the cost centre, the accounts and the charts this request is booked to. */
async function usedCodes(organizationId: string, a: About): Promise<Used[]> {
  const booked = (a.booked ?? []).filter(b => b.chartId), charts = booked.length ? await prisma.chartOfAccount.findMany({ where: { organizationId, id: { in: booked.map(b => b.chartId!) } }, select: { id: true, name: true, reviewers: true, segments: { select: { position: true, linkedLookupType: true, id: true } } } }) : [];
  const out: Used[] = charts.map(c => ({ name: c.name, reviewers: c.reviewers })), lists: { type: string; code: string }[] = [], own: { segmentId: string; code: string }[] = [];
  for (const b of booked) for (const [p, code] of Object.entries((b.codes ?? {}) as Codes)) {
    const part = code ? charts.find(c => c.id === b.chartId)?.segments.find(s => String(s.position) === p) : null;
    if (part) { if (part.linkedLookupType) lists.push({ type: part.linkedLookupType, code }); else own.push({ segmentId: part.id, code }); }
  }
  // A cost centre, category or department can be on the request without being part of an account code.
  const words = [...a.costCenters.map(label => ({ type: "COST_CENTER", label })), { type: "CATEGORY", label: a.category }, { type: "DEPARTMENT", label: a.department }].filter((x): x is { type: string; label: string } => !!x.label);
  const [entries, values] = await Promise.all([
    lists.length + words.length ? prisma.lookup.findMany({ where: { organizationId, OR: [...lists, ...words] }, select: { id: true, code: true, label: true, reviewers: true } }) : [],
    own.length ? prisma.coaSegmentValue.findMany({ where: { OR: own }, select: { code: true, description: true, reviewers: true } }) : [],
  ]);
  return [...out, ...entries.map(e => ({ name: plainLabel(e), reviewers: e.reviewers })), ...values.map(v => ({ name: plainLabel({ code: v.code, label: v.description }), reviewers: v.reviewers }))];
}

/**
 * Adds the reviews that come from the codes. Where the approval rules already ask Finance or Procurement in general, the
 * people named on the code are the ones asked. The rest happen side by side, after the other approvals.
 */
export async function withCodeReviews(organizationId: string, a: About, base: ApprovalStepDef[]): Promise<{ steps: ApprovalStepDef[]; added: number }> {
  const reviews = reviewsFor(await usedCodes(organizationId, a));
  if (reviews.length === 0) return { steps: base, added: 0 };
  const people = await peopleIn(organizationId, { users: reviews.flatMap(r => r.who.users), groups: reviews.flatMap(r => r.who.groups) });
  const steps = base.map(s => ({ ...s })), last = Math.max(0, ...steps.map(s => s.sequence)), taken = new Set<ApprovalStepDef>();
  for (const r of reviews) {
    const w = REVIEWS[r.key], who = people.of(r.who), several = reviews.filter(x => x.key === r.key).length > 1;
    const open = w.stepType === "CUSTOM" ? undefined : steps.find(s => s.stepType === w.stepType && s.sequence <= last && !s.assignedUserId && s.approverUserIds.length === 0 && !taken.has(s));
    if (open) { open.approverUserIds = who; open.stepLabel ??= w.step; taken.add(open); continue; }
    steps.push({ stepType: w.stepType as ApprovalStepType, stepLabel: several ? `${w.step}, ${r.codes[0]}`.slice(0, 80) : w.step, sequence: last + 1, assignedUserId: null, approverUserIds: who, approverMode: "ANY" });
  }
  return { steps, added: reviews.length };
}

/** For a log or a message: which codes, without the words. */
export const bookedText = (b: Booked[]) => b.map(x => codeString(x.codes as Codes)).filter(Boolean).join("; ");
