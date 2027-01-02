import { inTurn } from "@/lib/approval-branches";
import type { LicenseModule } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { describe, KINDS, type LogRow } from "@/lib/activity-words";
import { describeAction } from "@/lib/agents/describe";
import { AGENTS, getAgent } from "@/lib/agents/registry";
import { pendingActions } from "@/lib/agents/runtime";
import { RULE_MODULES } from "@/lib/approval-rule-schema";
import { has, list, lower, quoted, some, sums, upper, type Ctx } from "@/lib/assistant/context";
import type { Found, Item } from "@/lib/assistant/types";
import type { Ask } from "@/lib/assistant/understand";
import { resolveApprovalSteps } from "@/lib/approval-matrix";
import { getAuditLogs } from "@/lib/audit";
import { workspaceCurrency } from "@/lib/intake/assist";
import { parseAmount } from "@/lib/intake/draft";
import { budgetsWithUsage } from "@/lib/budget";
import { defaultRouteWords, limitsFor } from "@/lib/default-route";
import { ago, day, money } from "@/lib/format";
import { INTEGRATION_CATALOG } from "@/lib/integrations-catalog";
import { KIND } from "@/lib/integrations/words";
import { ALL_MODULES, MODULE_CATALOG, planLabel } from "@/lib/license-catalog";
import { seatUsage } from "@/lib/licensing";
import { POLICIES, policySentence, type PolicyParams, type PolicyType } from "@/lib/policy-words";
import { plainLabel } from "@/lib/account-codes";
import { chartsFor } from "@/lib/account-codes-server";
import { codeName, FIXED, inWords, readConditions, type NameOf } from "@/lib/rule-conditions";
import { accessOf, listLabel, listUse, LISTS, QUESTION_TYPES, ROLES, RULES, SCOPES, STEPS, type RoleKey, type StepKey } from "@/lib/settings-words";

// How the workspace is set up. Whoever calls these has already checked that the person can open the matching page.

const hit = (words: string[], ...texts: (string | null | undefined)[]) => { const t = texts.filter(Boolean).join(" ").toLowerCase(); return words.length > 0 && words.every(w => t.includes(w.length > 4 ? w.replace(/s$/, "") : w)); };
/** Those the words name, or everything when they name nothing. */
function named<T>(rows: T[], words: string[], text: (r: T) => (string | null | undefined)[]) { const some = rows.filter(r => hit(words, ...text(r))); return { rows: some.length ? some : rows, matched: some.length > 0, lost: words.length > 0 && some.length === 0 }; }
const lost = (words: string[]) => `I found nothing for ${quoted(words)}, so this is everything. `;

// ─── Controls ────────────────────────────────────────────────────────────────

export async function policies(c: Ctx): Promise<Found> {
  const rows = await prisma.policyRule.findMany({ where: { organizationId: c.org.id }, orderBy: [{ active: "desc" }, { createdAt: "asc" }] }), on = rows.filter(r => r.active).length, admin = c.me.role === "ADMIN", unused = (Object.keys(POLICIES) as PolicyType[]).filter(t => !rows.some(r => r.type === t && r.active)), currency = await workspaceCurrency(c.org.id);
  // True until they have a contract policy of their own, even one that's off.
  const usual = has(c, "CONTRACTS") && !rows.some(r => r.type === "REQUIRE_CONTRACT") ? ` Services of ${money(limitsFor(currency).large, currency)} or more need a signed contract first, unless you set a contract policy of your own.` : "";
  return {
    text: `${rows.length ? `${some(on, "policy", "policies")} ${on === 1 ? "is" : "are"} switched on${rows.length > on ? `, and ${rows.length - on} ${rows.length - on === 1 ? "is" : "are"} off` : ""}. ${on === 1 ? "It applies" : "They apply"} to every request.` : "No policies are set, so requests follow the approval rules."}${usual}`,
    items: rows.slice(0, 10).map(r => ({ label: r.name, detail: policySentence(r.type, r.params as PolicyParams), status: r.active ? { label: "On", tone: "good" } : { label: "Off", tone: "quiet" } })),
    note: unused.length ? `Also available: ${list(unused.map(t => lower(POLICIES[t].title)))}.` : undefined, links: [{ label: "Policies", href: "/policies" }],
    next: ["How do I test a policy?", ...(admin ? ["How do I approve small purchases automatically?"] : [])], about: { area: "policies" },
  };
}

export async function budgets(c: Ctx, a: Ask, text: string): Promise<Found> {
  const all = (await budgetsWithUsage(c.org.id)).filter(b => b.active && b.endDate >= c.now && b.startDate <= c.now), t = text.toLowerCase(), pick = named(all, a.words, b => [b.name, b.department, b.costCenter, b.category]);
  const link = { label: "Budgets", href: "/budgets" }, about = { area: "budgets" as const }, admin = c.me.role === "ADMIN";
  if (all.length === 0) return { text: "No budget covers today, so requests aren't checked against one.", links: [link], next: admin ? ["How do I add a budget?"] : [], about };
  const tight = /\b(nearly|almost|over|used up|close|tight|exceed\w*|run(ning)? out)\b/.test(t) && !pick.matched, rows = [...(tight ? all.filter(b => b.pct >= b.warnPct) : pick.rows)].sort((x, y) => y.pct - x.pct), over = rows.filter(b => b.remaining < 0).length;
  const state = (b: (typeof all)[number]): Item["status"] => (b.remaining < 0 ? { label: "Over", tone: "bad" } : b.pct >= b.warnPct ? { label: "Nearly used", tone: "waiting" } : { label: "On track", tone: "good" });
  const scope = (b: (typeof all)[number]) => [b.department, b.costCenter, b.category].filter(Boolean).join(", ") || "Everything", left = sums(rows.filter(b => b.remaining > 0).map(b => ({ currency: b.currency, amount: b.remaining })));
  const one = rows.length === 1 && pick.matched ? rows[0] : null;
  if (one) return {
    text: `${one.name} has ${one.remaining >= 0 ? `${money(one.remaining, one.currency)} left of ${money(one.amount, one.currency)}` : `gone over by ${money(-one.remaining, one.currency)}`}, with ${Math.round(one.pct)}% used.`,
    facts: [["Covers", scope(one)], ["Runs", `${day(one.startDate)} to ${day(one.endDate)}`], ["Ordered", money(one.ordered, one.currency)], ["Requested, not ordered yet", money(one.requested, one.currency)], ["Going over", one.hardStop ? "Refused" : "An Admin has to approve it"]], links: [link], next: ["Which budgets are nearly used?", "What happens when we go over budget?"], about,
  };
  return {
    text: `${pick.lost && !tight ? lost(a.words) : ""}${tight ? (rows.length ? `${some(rows.length, "budget")} ${rows.length === 1 ? "is" : "are"} nearly used or over.` : "None of the budgets are close to their limit.") : `${some(rows.length, "budget")} ${rows.length === 1 ? "covers" : "cover"} today${left ? `, with ${left} left` : ""}.${over ? ` ${over} ${over === 1 ? "has" : "have"} gone over.` : ""}`}`,
    items: rows.slice(0, 6).map(b => ({ label: b.name, detail: `${scope(b)}. ${b.remaining >= 0 ? `${money(b.remaining, b.currency)} left of ${money(b.amount, b.currency)}` : `${money(-b.remaining, b.currency)} over ${money(b.amount, b.currency)}`}`, value: `${Math.round(b.pct)}%`, status: state(b) })),
    note: rows.length > 1 && !tight ? "Budgets can overlap, so the same order may count towards more than one." : undefined, links: [link], next: [tight ? "How much budget is left?" : "Which budgets are nearly used?", "What happens when we go over budget?"], about,
  };
}

const FREEDOM: Record<string, string> = { SUGGEST: "They ask before sending or changing anything", ACT_NOTIFY: "They act on their own, and you get one email a day with what they did", AUTO: "They act on their own, and what they did is listed on the Agents page" };
export async function agents(c: Ctx, a: Ask, text: string): Promise<Found> {
  const mine = AGENTS.filter(g => has(c, g.module)), link = { label: "Agents", href: "/agents" }, about = { area: "agents" as const }, week = new Date(c.now.getTime() - 7 * 86_400_000), t = text.toLowerCase();
  const [waiting, runs, done] = await Promise.all([pendingActions(c.org.id, getAgent), prisma.agentRun.findMany({ where: { organizationId: c.org.id }, orderBy: { startedAt: "desc" }, distinct: ["agentKey"], take: 50, select: { agentKey: true, status: true, summary: true, startedAt: true } }), prisma.agentAction.count({ where: { organizationId: c.org.id, status: "EXECUTED", createdAt: { gt: week } } })]);
  const title = (k: string) => mine.find(g => g.key === k)?.title ?? "An agent", pick = named(mine, a.words, g => [g.title, g.description]);
  if (/\b(waiting|need|approve|decide|pending|asking|suggest)\w*/.test(t)) return {
    text: waiting.length ? `The agents are waiting for you to decide on ${some(waiting.length, "thing")}.` : "The agents aren't waiting for anything.",
    items: waiting.slice(0, 5).map(w => { const d = describeAction(w); return { label: d.title, href: d.href, detail: `${title(w.agentKey)}, ${ago(w.createdAt, c.now)}` }; }), links: [{ ...link, label: waiting.length > 5 ? `See all ${waiting.length}` : link.label }], next: ["What can the agents do?", "How do I change what agents may do alone?"], about,
  };
  const rows = pick.rows;
  return {
    text: pick.matched && rows.length === 1 ? `${rows[0].title}: ${rows[0].description}` : `${some(mine.length, "agent")} ${mine.length === 1 ? "works" : "work"} for you. ${FREEDOM[c.org.agentAutonomy]}. ${done ? `They did ${some(done, "thing")} in the last week` : "They did nothing in the last week"}${waiting.length ? `, and ${waiting.length} ${waiting.length === 1 ? "is" : "are"} waiting for your decision` : ""}.`,
    items: rows.slice(0, 10).map(g => { const r = runs.find(x => x.agentKey === g.key); return { label: g.title, detail: rows.length === 1 ? (r ? r.summary ?? undefined : undefined) : g.description.match(/^.*?[.](?= [A-Z]|$)/)?.[0] ?? g.description, status: !r ? undefined : r.status === "FAILED" ? { label: "Didn't finish", tone: "bad" } : r.status === "WAITING_HUMAN" ? { label: "Waiting for you", tone: "waiting" } : { label: `Ran ${ago(r.startedAt, c.now)}`, tone: "quiet" } }; }),
    links: [link], next: ["What are the agents waiting for?", "How do I change what agents may do alone?"], about,
  };
}

// ─── Workspace settings ──────────────────────────────────────────────────────

const KINDS_OF_RULE = { BLOCK: "Stops the request", WARN: "Warns the requester", WATCH: "Keeps informed" } as const;
export async function rules(c: Ctx, a: Ask, text = ""): Promise<Found> {
  const org = { organizationId: c.org.id }, link = { label: "Approval rules", href: "/settings?tab=rules" }, about = { area: "rules" as const };
  const LAST_STEP = `When no rule fits: ${lower(defaultRouteWords(await workspaceCurrency(c.org.id)))}`;
  const groups = await prisma.approvalGroup.findMany({ where: org, orderBy: { name: "asc" }, select: { id: true, name: true, description: true, members: { select: { user: { select: { name: true } } } } } });
  if (/\bgroups?\b/i.test(text)) return groups.length ? { text: `There ${groups.length === 1 ? "is" : "are"} ${some(groups.length, "approval group")}.`, items: groups.slice(0, 10).map(g => ({ label: g.name, detail: `${g.members.map(m => m.user.name).join(", ") || "Nobody yet"}${g.description ? `. ${g.description}` : ""}` })), links: [{ label: "Approval groups", href: "/settings?tab=groups" }], next: ["How do I make an approval group?", "What are our approval rules?"], about }
    : { text: "There are no approval groups yet. A group lets you name several people at once in a rule or on an account code.", links: [{ label: "Approval groups", href: "/settings?tab=groups" }], next: ["How do I make an approval group?"], about };
  const all = await prisma.approvalRule.findMany({ where: { ...org, module: { in: RULE_MODULES } }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }], include: { steps: { orderBy: [{ sequence: "asc" }, { stepLabel: "asc" }] } } });
  const values = (f: string) => all.flatMap(r => (readConditions(r.conditions) ?? []).filter(x => x.field === f).flatMap(x => x.values)), ids = [...new Set([...all.flatMap(r => [...r.watcherUserIds, ...r.steps.flatMap(s => [...s.approverUserIds, ...(s.assignedUserId ? [s.assignedUserId] : [])])]), ...values("requester")])];
  const [users, suppliers, charts, budget] = await Promise.all([
    prisma.user.findMany({ where: { ...org, id: { in: ids } }, select: { id: true, name: true } }), prisma.supplier.findMany({ where: { ...org, id: { in: values("supplier") } }, select: { id: true, name: true } }),
    values("chart").length + values("code").length ? chartsFor(c.org.id, true) : [], prisma.budget.findFirst({ where: org, select: { currency: true } }),
  ]);
  const plainCharts = charts.map(x => ({ ...x, parts: x.parts.map(p => ({ ...p, options: p.options.map(o => ({ code: o.code, label: plainLabel(o) })) })) }));
  const people = new Map([...users, ...groups].map(u => [u.id, u.name])), known = new Map([...users, ...suppliers, ...charts].map(x => [x.id, x.name])), currency = budget?.currency;
  const sum = (n: unknown) => (currency ? money(Number(n), currency) : Number(n).toLocaleString("en-GB"));
  const said: NameOf = (f, v) => f === "part" || f === "partCode" ? codeName(plainCharts, v, f) : known.get(v) ?? FIXED[f]?.find(o => o.value === v)?.label ?? (f === "code" ? codeName(plainCharts, v, "partCode") : v);
  const when = (r: (typeof all)[number]) => [r.minAmount != null && r.maxAmount != null ? `from ${sum(r.minAmount)} to ${sum(r.maxAmount)}` : r.minAmount != null ? `of ${sum(r.minAmount)} or more` : r.maxAmount != null ? `up to ${sum(r.maxAmount)}` : "of any amount", r.category ? `in ${r.category}` : "", r.department ? `from ${r.department}` : "", (readConditions(r.conditions) ?? []).map(x => inWords(x, said)).map((s, i) => `${i ? "and" : "where"} ${lower(s)}`).join(" ")].filter(Boolean).join(" ");
  const names = (us: string[], gs: string[]) => [...gs, ...us].map(i => people.get(i)).filter((x): x is string => !!x);
  const who = (s: (typeof all)[number]["steps"][number]) => { const n = names(s.approverUserIds.length ? s.approverUserIds : s.assignedUserId ? [s.assignedUserId] : [], s.approverGroupIds); return n.length ? list(n, s.approverMode === "ALL" ? "and" : "or") : lower(s.stepLabel || STEPS[s.stepType as StepKey]?.label || "someone you choose"); };
  if (all.length === 0) return { text: `There are no approval rules yet. ${LAST_STEP}`, links: [link], next: ["How do I add an approval rule?"], about };
  const only = /\b(block\w*|stop\w*)\b/i.test(text) ? "BLOCK" : /\bwarn\w*\b/i.test(text) ? "WARN" : /\b(watch\w*|informed)\b/i.test(text) ? "WATCH" : null, mine = only ? all.filter(r => r.kind === only) : all, kind = only && RULES[only];
  if (kind && mine.length === 0) return { text: kind.empty, links: [{ label: kind.label, href: `/settings?tab=rules&kind=${only!.toLowerCase()}` }], next: ["How do I stop a request from being submitted?", "How do I keep someone informed about requests?"], about };
  const words = only ? a.words.filter(w => !/^(block|stop|warn|watch|inform|submission)/.test(w)) : a.words, pick = named(mine, words, r => [r.name, r.category, r.department, when(r), ...r.steps.map(who)]), approving = mine.filter(r => r.active && r.kind === "APPROVAL").length, on = mine.filter(r => r.active).length, others = on - approving;
  const does = (r: (typeof all)[number]) => r.kind === "WATCH" ? `${KINDS_OF_RULE.WATCH}: ${list(names(r.watcherUserIds, r.watcherGroupIds)) || "nobody"}, for requests ${when(r)}` : r.kind === "BLOCK" || r.kind === "WARN" ? `${KINDS_OF_RULE[r.kind]}, for requests ${when(r)}. "${r.message ?? ""}"` : `Requests ${when(r)} go to ${inTurn(r.steps).map(g => `${g.map(who).join(" and ")}${g.length > 1 ? " at the same time" : ""}`).join(", then ") || "nobody"}`;
  return {
    text: `${pick.lost ? lost(words) : ""}${pick.matched ? `${some(pick.rows.length, "rule")} ${pick.rows.length === 1 ? "matches" : "match"} ${quoted(words)}.` : kind ? `${some(on, "rule")} of this kind ${on === 1 ? "is" : "are"} switched on.` : `${some(approving, "approval rule")} ${approving === 1 ? "is" : "are"} switched on.${approving > 1 ? " They're checked from the top, and the first one that fits is used." : ""}${others > 0 ? ` ${some(others, "other rule")} ${others === 1 ? "stops, warns about or follows" : "stop, warn about or follow"} requests.` : ""}`}`,
    items: pick.rows.slice(0, 10).map(r => ({ label: r.name, detail: does(r), ...(!r.active && { status: { label: "Off", tone: "quiet" as const } }) })),
    note: `${pick.rows.length > 10 ? `And ${pick.rows.length - 10} more. ` : ""}${only ? "" : LAST_STEP}` || undefined, links: [only ? { label: kind!.label, href: `/settings?tab=rules&kind=${only.toLowerCase()}` } : link], next: ["How do I add an approval rule?", "What happens if an approver doesn't answer?"], about,
  };
}

/** "Who approves 50,000 of IT hardware?", worked out the same way a request is. Null when no amount is given. */
export async function whoApproves(c: Ctx, text: string): Promise<Found | null> {
  const amount = /\d/.test(text) ? parseAmount(text) : null;
  if (!amount) return null;
  const t = text.toLowerCase(), known = await prisma.lookup.findMany({ where: { organizationId: c.org.id, type: { in: ["CATEGORY", "DEPARTMENT"] }, active: true }, select: { type: true, label: true } }), said = (type: string) => known.find(k => k.type === type && t.includes(k.label.toLowerCase()))?.label ?? null, category = said("CATEGORY"), department = said("DEPARTMENT");
  const chain = await resolveApprovalSteps(c.org.id, amount.value, amount.currency ?? await workspaceCurrency(c.org.id), category, department), people = new Map((await prisma.user.findMany({ where: { organizationId: c.org.id, id: { in: chain.flatMap(s => [...s.approverUserIds, ...(s.assignedUserId ? [s.assignedUserId] : [])]) } }, select: { id: true, name: true } })).map(u => [u.id, u.name]));
  return {
    text: `A request for ${amount.value.toLocaleString("en-GB")}${category ? ` in ${category}` : ""}${department ? ` from ${department}` : ""} is approved by ${chain.length === 1 ? "one step" : `${chain.length} steps, in this order`}.${inTurn(chain).some(g => g.length > 1) ? " Some are asked at the same time." : ""}`,
    steps: chain.map(s => { const beside = chain.some(x => x !== s && x.sequence === s.sequence) ? ", alongside others" : "", names = (s.approverUserIds.length ? s.approverUserIds : s.assignedUserId ? [s.assignedUserId] : []).map(i => people.get(i)).filter((x): x is string => !!x); return `${names.length ? list(names, s.approverMode === "ALL" ? "and" : "or") : s.stepLabel || STEPS[s.stepType as StepKey]?.label || "Procurement"}${beside}`; }),
    note: `The ${category ? "" : "category, "}supplier and account code can change this. Policies and budgets can add an approval, or approve it outright.`, links: [{ label: "New request", href: "/intake" }, ...(c.me.role === "ADMIN" ? [{ label: "Approval rules", href: "/settings?tab=rules" }] : [])], next: ["What happens if an approver doesn't answer?"], about: { area: "rules" },
  };
}

const SIGN_IN = { active: undefined, invited: { label: "Invited", tone: "waiting" }, new: { label: "Not invited", tone: "waiting" }, off: { label: "Switched off", tone: "quiet" } } as const;
export async function people(c: Ctx, a: Ask, text: string): Promise<Found> {
  const all = await prisma.user.findMany({ where: { organizationId: c.org.id }, orderBy: { name: "asc" }, select: { name: true, email: true, role: true, department: true, jobTitle: true, authId: true, inviteStatus: true, invitedAt: true, delegateId: true, outOfOfficeUntil: true, manager: { select: { name: true } } } }), seats = await seatUsage(c.org.id), t = text.toLowerCase();
  const link = { label: "People", href: "/settings?tab=people" }, about = { area: "people" as const }, label = (r: string) => ROLES[r as RoleKey]?.label ?? r;
  if (/\bwhat can (each|every|an?|the)\b|\broles\b|\bpermissions?\b/.test(t) && !/\bwho\b/.test(t)) return { text: "There are four roles, and each can do what the one before it can.", facts: Object.values(ROLES).map(r => [r.label, r.can] as [string, string]), links: [link], next: ["Who has access?", "How do I change or remove someone's access?"], about };
  const role = ([["ADMIN", /\badmin/], ["PROCUREMENT", /\b(in|from|are) procurement\b|\bprocurement (team|people|users?)\b/], ["APPROVER", /\bapprovers\b|\bcan approve\b/], ["REQUESTOR", /\breques?tors?\b|\brequesters?\b/]] as [string, RegExp][]).find(([, r]) => r.test(t))?.[0];
  const waiting = /\b(invited|not (yet )?(signed|joined|accepted)|haven'?t (signed|joined|accepted))\b/.test(t), off = /\b(switched off|deactivated|inactive|no access|left)\b/.test(t), words = a.words.filter(w => !/^(admin|procurement|approver|request[eo]r|joined|accepted|invited|deactivated|switched|has|give)/.test(w)), pick = named(all, words, u => [u.name, u.email, u.department, u.jobTitle]);
  const rows = (pick.matched ? pick.rows : all).filter(u => (!role || pick.matched || u.role === role) && (waiting ? ["invited", "new"].includes(accessOf(u)) : off ? accessOf(u) === "off" : pick.matched || accessOf(u) !== "off"));
  if (pick.matched && rows.length === 1) {
    const u = rows[0], s = accessOf(u);
    return { text: `${u.name} is ${label(u.role) === "Admin" || label(u.role) === "Approver" ? "an" : "a"} ${label(u.role) === "Procurement" ? "member of Procurement" : label(u.role)}. ${s === "active" ? "They can sign in." : s === "off" ? "Their access is switched off." : s === "invited" ? `They were invited${u.invitedAt ? ` ${ago(u.invitedAt, c.now)}` : ""} and haven't signed in yet.` : "They haven't been invited yet."}`, facts: [["Email", u.email], ...(u.jobTitle ? [["Job title", u.jobTitle] as [string, string]] : []), ...(u.department ? [["Department", u.department] as [string, string]] : []), ["Manager", u.manager?.name ?? "None set"], ...(u.outOfOfficeUntil && u.outOfOfficeUntil > c.now ? [["Away until", day(u.outOfOfficeUntil)] as [string, string]] : [])], links: [link], next: ["What can each role do?", "How do I change or remove someone's access?"], about };
  }
  const count = (r: string) => all.filter(u => u.role === r && accessOf(u) !== "off").length;
  return {
    text: `${pick.lost && !role && !waiting && !off ? lost(words) : ""}${role ? `${some(rows.length, "person", "people")} ${rows.length === 1 ? "has" : "have"} the ${label(role)} role.` : waiting ? (rows.length ? `${some(rows.length, "person", "people")} ${rows.length === 1 ? "hasn't" : "haven't"} signed in yet.` : "Everyone who was invited has signed in.") : off ? (rows.length ? `${some(rows.length, "person", "people")} ${rows.length === 1 ? "has" : "have"} had their access switched off.` : "Nobody's access is switched off.") : `${some(rows.length, "person", "people")} ${rows.length === 1 ? "has" : "have"} access${seats.limit === null ? "" : `, out of ${some(seats.limit, "seat")}`}.`}`,
    facts: role || waiting || off || pick.matched ? undefined : (Object.keys(ROLES) as RoleKey[]).map(r => [ROLES[r].label, String(count(r))] as [string, string]),
    items: rows.slice(0, 8).map(u => ({ label: u.name, detail: [label(u.role), u.department].filter(Boolean).join(", "), status: SIGN_IN[accessOf(u)] })), note: rows.length > 8 ? `And ${rows.length - 8} more.` : undefined, links: [link], next: ["What can each role do?", "How do I invite someone?", ...(waiting ? [] : ["Who hasn't signed in yet?"])], about,
  };
}

export async function questions(c: Ctx, a: Ask): Promise<Found> {
  const all = await prisma.customField.findMany({ where: { organizationId: c.org.id, active: true, ...(!has(c, "INTAKE_TO_PO") && { entity: "SUPPLIER" }) }, orderBy: [{ entity: "asc" }, { sortOrder: "asc" }] }), link = { label: "Questions", href: "/settings?tab=questions" }, about = { area: "questions" as const };
  if (all.length === 0) return { text: "You don't ask anything beyond the standard forms.", links: [link], next: ["How do I add a question to the form?"], about };
  const pick = named(all, a.words, q => [q.name, q.entity, ...q.categories]), n = (e: string) => all.filter(q => q.entity === e).length;
  return {
    text: `${pick.lost ? lost(a.words) : ""}You ask ${some(all.length, "extra question")}: ${list([n("REQUISITION") ? `${n("REQUISITION")} on requests` : "", n("SUPPLIER") ? `${n("SUPPLIER")} about suppliers` : "", all.length - n("REQUISITION") - n("SUPPLIER") ? `${all.length - n("REQUISITION") - n("SUPPLIER")} elsewhere` : ""].filter(Boolean))}.`,
    items: pick.rows.slice(0, 8).map(q => ({ label: q.name, detail: [q.entity === "SUPPLIER" ? "Suppliers" : "Requests", QUESTION_TYPES[q.fieldType as keyof typeof QUESTION_TYPES], q.categories.length ? `only for ${list(q.categories)}` : ""].filter(Boolean).join(", "), ...(q.required && { status: { label: "Must be answered", tone: "quiet" as const } }) })), note: pick.rows.length > 8 ? `And ${pick.rows.length - 8} more.` : undefined, links: [link], next: ["How do I add a question to the form?"], about,
  };
}

export async function lists(c: Ctx, a: Ask, text: string): Promise<Found> {
  const groups = await prisma.lookup.groupBy({ by: ["type"], where: { organizationId: c.org.id, active: true }, _count: true }), count = new Map(groups.map(g => [g.type, g._count])), t = text.toLowerCase(), link = { label: "Lists", href: "/settings?tab=lists" }, about = { area: "lists" as const };
  const types = [...new Set([...Object.keys(LISTS), ...count.keys()])], stem = (s: string) => s.toLowerCase().replace(/ies$/, "").replace(/es$|s$/, "").replace("centre", "cent"), one = types.find(x => t.includes(stem(listLabel(x)))) ?? (/\bcommodit/.test(t) ? "COMMODITY" : /\bunits?\b/.test(t) ? "UNIT_OF_MEASURE" : null);
  if (one) {
    const rows = await prisma.lookup.findMany({ where: { organizationId: c.org.id, type: one, active: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { code: true, label: true } }), pick = named(rows, a.words, r => [r.code, r.label]);
    return { text: rows.length ? `${pick.lost ? lost(a.words) : ""}${listLabel(one)} has ${some(rows.length, "value")}. ${listUse(one)}` : `${listLabel(one)} is empty. ${listUse(one)}`, items: pick.rows.slice(0, 12).map(r => ({ label: r.label, value: r.code === r.label ? undefined : r.code })), note: pick.rows.length > 12 ? `And ${pick.rows.length - 12} more.` : undefined, links: [link], next: ["How do I add a category?", "What lists do we have?"], about };
  }
  return { text: "These are the choices people get on forms.", items: types.map(x => ({ label: listLabel(x), detail: listUse(x), value: String(count.get(x) ?? 0) })), links: [link], next: ["Which categories do we have?", "How do I add a category?"], about };
}

export async function codes(c: Ctx, a: Ask): Promise<Found> {
  const charts = await prisma.chartOfAccount.findMany({ where: { organizationId: c.org.id }, orderBy: { name: "asc" }, include: { segments: { orderBy: { position: "asc" }, include: { _count: { select: { values: { where: { isActive: true } } } } } } } }), link = { label: "Chart of accounts", href: "/settings?tab=codes" }, about = { area: "codes" as const };
  if (charts.length === 0) return { text: "There are no account codes yet, so purchases aren't booked to one.", links: [link], next: ["How do I add account codes?"], about };
  if (a.words.length) {
    const q = a.words.join(" "), found = await prisma.coaSegmentValue.findMany({ where: { isActive: true, segment: { chartOfAccount: { organizationId: c.org.id } }, OR: [{ code: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }] }, orderBy: { code: "asc" }, take: 9, include: { segment: { select: { name: true, chartOfAccount: { select: { name: true } } } } } });
    if (found.length) return { text: `${found.length > 8 ? "These are the first codes" : some(found.length, "code")} matching ${quoted(a.words)}.`, items: found.slice(0, 8).map(v => ({ label: v.description || v.code, value: v.code, detail: `${v.segment.name}, ${v.segment.chartOfAccount.name}` })), links: [link], next: ["Which account codes do we have?"], about };
  }
  return {
    text: `${a.words.length ? lost(a.words) : ""}You have ${some(charts.length, "chart")} of account codes.`.replace(/(\d+) charts of/, "$1 charts of"),
    items: charts.flatMap(k => (k.segments.length ? k.segments.map(s => ({ label: s.name, detail: `${k.name}, part ${s.position}${s.isRequired ? ", must be chosen" : ""}${s.linkedLookupType ? `, taken from the ${lower(listLabel(s.linkedLookupType))} list` : ""}`, value: s.linkedLookupType ? undefined : some(s._count.values, "code") })) : [{ label: k.name, detail: "No parts yet" }])).slice(0, 12), links: [link], next: ["How do I add account codes?"], about,
  };
}

export async function plan(c: Ctx): Promise<Found> {
  const seats = await seatUsage(c.org.id), o = c.org, mods = c.who.modules as LicenseModule[], missing = ALL_MODULES.filter(m => !mods.includes(m)), days = (h: number) => some(Math.round(h / 24), "day");
  return {
    text: `${o.name} is on the ${planLabel(o.plan)} plan, with ${list(mods.map(m => MODULE_CATALOG[m].label))}.`,
    facts: [["Seats", seats.limit === null ? `${seats.used} used, no limit` : `${seats.used} of ${seats.limit} used, ${seats.remaining} left`], ["Runs until", o.licenseExpiresAt ? day(o.licenseExpiresAt) : "No end date"], ...(has(c, "INTAKE_TO_PO") ? [["Approvers are reminded", `After ${days(o.approvalReminderHours)}`], ["Someone else is told", `After ${days(o.approvalEscalationHours)}`]] as [string, string][] : [])],
    note: missing.length ? `Not included: ${list(missing.map(m => MODULE_CATALOG[m].label))}.` : undefined, links: [{ label: "Workspace settings", href: "/settings" }], next: ["What can I change in settings?", "Who has access?", "How do I get more seats or modules?"], about: { area: "plan" },
  };
}

// ─── Connections, activity and the API ───────────────────────────────────────

export async function connections(c: Ctx, text: string): Promise<Found> {
  const rows = await prisma.integration.findMany({ where: { organizationId: c.org.id, key: { in: INTEGRATION_CATALOG.map(d => d.key) }, status: { not: "DISCONNECTED" } }, orderBy: { name: "asc" }, select: { key: true, name: true, status: true, lastSyncAt: true, lastError: true } }), t = text.toLowerCase(), about = { area: "connections" as const }, next = c.me.role === "ADMIN" ? ["How do I connect another system?", "What goes to a connected system?"] : ["What goes to a connected system?"];
  // "SAP" is two systems and "Microsoft" two more, so a whole name wins over its first word.
  const asks = INTEGRATION_CATALOG.filter(d => t.includes(d.name.toLowerCase())), near = asks.length ? asks : INTEGRATION_CATALOG.filter(d => { const w = d.name.toLowerCase().split(/\W/).filter(x => x.length > 2 && !["microsoft", "online", "prime", "smart", "cloud"].includes(x)); return w.some(x => new RegExp(`\\b${x}\\b`).test(t)); });
  const asked = near.find(d => rows.some(r => r.key === d.key)) ?? near[0], on = asked && rows.find(r => r.key === asked.key), link = asked ? { label: asked.name, href: `/integrations/${asked.key}` } : { label: "Connections", href: "/integrations" };
  // Several go by that name, such as "SAP", and none is connected.
  if (near.length > 1 && !on) return { text: `${list(near.map(d => d.name))} aren't connected, but each can be. Open one under Connections to see what it takes and what you need.`, links: near.map(d => ({ label: d.name, href: `/integrations/${d.key}` })), next, about };
  if (asked && !on) return { text: `${asked.name} isn't connected, but it can be. ${asked.via === "chat" ? "News is posted in a channel there once it is." : `Once it is, it gets ${list(asked.sends.map(k => KIND[k]))}.`}`, note: asked.need, links: [link], next, about };
  const show = on ? [on] : rows;
  return {
    text: on ? `${on.name} is ${on.status === "PAUSED" ? "connected, but paused" : "connected"}.` : rows.length ? `${some(rows.length, "system")} ${rows.length === 1 ? "is" : "are"} connected.` : `Nothing is connected yet. ${INTEGRATION_CATALOG.length} systems can be, from Coupa and SAP Ariba to NetSuite, QuickBooks, Tally, Slack and Microsoft Teams.`,
    items: show.map(r => ({ label: r.name, detail: r.lastError ?? (r.lastSyncAt ? `Last sent ${ago(r.lastSyncAt, c.now)}` : "Nothing sent yet"), href: `/integrations/${r.key}`, status: r.status === "CONNECTED" && !r.lastError ? { label: "Connected", tone: "good" } : { label: r.status === "PAUSED" ? "Paused" : "Needs a look", tone: "waiting" } })), links: [link], next, about,
  };
}

const OPEN: Record<string, string> = { REQUISITION: "requisitions", PURCHASE_ORDER: "purchase-orders", GOODS_RECEIPT: "inventory", SUPPLIER: "suppliers", CONTRACT: "contracts", SOURCING: "sourcing", INVOICE: "invoices" };
const SORT: [string, RegExp][] = [["REQUISITION", /\brequ(ests?|isitions?)\b/], ["GOODS_RECEIPT", /\b(receipts?|inventory)\b/], ["PURCHASE_ORDER", /\borders?\b/], ["SUPPLIER", /\b(suppliers?|vendors?)\b/], ["CONTRACT", /\bcontracts?\b/], ["INVOICE", /\binvoices?\b/], ["APPROVAL_RULE", /\b(approval )?rules?\b/], ["POLICY", /\bpolic(y|ies)\b/], ["BUDGET", /\bbudgets?\b/], ["USER", /\b(people|users?|access)\b/], ["CATALOG", /\bcatalog/], ["AGENT", /\bagents?\b/], ["WORKSPACE", /\bworkspace\b/]];
export async function activity(c: Ctx, a: Ask, text: string): Promise<Found> {
  const t = text.toLowerCase(), entity = SORT.find(([, r]) => r.test(t))?.[0], midnight = new Date(c.now); midnight.setHours(0, 0, 0, 0);
  const q = a.words.join(" ").slice(0, 100), today = /\btoday\b/.test(t), get = (o: object) => getAuditLogs(c.org.id, { limit: 60, ...o });
  let rows = await get({ entity, q: q || undefined }), said = "";
  if (q && rows.length === 0) { rows = await get({ entity }); said = `I found nothing for ${quoted(a.words)}, so this is the latest. `; }
  if (today) rows = rows.filter(r => r.createdAt >= midnight);
  const about = entity ? ` about ${lower(KINDS[entity])}` : "", p = new URLSearchParams({ ...(entity && { entity }), ...(q && !said && { q }) });
  return {
    text: `${said}${rows.length ? (today ? `${rows.length >= 60 ? "At least 60 things" : some(rows.length, "thing")} happened today${about}. The latest:` : `The latest${about}${q && !said ? ` for ${quoted(a.words)}` : ""}:`) : today ? `Nothing${about} has happened today.` : "Nothing is on record yet."}`,
    items: rows.slice(0, 6).map(r => { const m = r.request as LogRow["request"], page = m.entityId && m.action !== "DELETED" ? OPEN[m.entity ?? ""] : undefined; return { label: describe(r as LogRow), detail: ago(r.createdAt, c.now), href: page ? `/${page}/${m.entityId}` : undefined }; }),
    links: [{ label: "Open Activity", href: `/history${p.size ? `?${p}` : ""}` }], next: ["What changed today?", "How do I download the activity log?"].filter(x => !(today && /today/.test(x))), about: { area: "activity" },
  };
}

export async function developer(c: Ctx): Promise<Found> {
  const rows = await prisma.apiClient.findMany({ where: { organizationId: c.org.id }, orderBy: [{ active: "desc" }, { createdAt: "asc" }], select: { name: true, scopes: true, active: true, lastUsedAt: true } }), on = rows.filter(r => r.active).length;
  return {
    text: rows.length ? `${some(on, "system")} ${on === 1 ? "has" : "have"} access to your workspace.` : "No other system has access to your workspace.",
    items: rows.slice(0, 8).map(r => ({ label: r.name, detail: `${upper(list(r.scopes.map(s => lower(SCOPES[s] ?? s)))) || "No permissions"}. ${r.lastUsedAt ? `Last used ${ago(r.lastUsedAt, c.now)}` : "Never used"}`, status: r.active ? { label: "On", tone: "good" } : { label: "Off", tone: "quiet" } })),
    links: [{ label: "Developer", href: "/developer" }], next: ["How do I connect to the API?"], about: { area: "developer" },
  };
}
