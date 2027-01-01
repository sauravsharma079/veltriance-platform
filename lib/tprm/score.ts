import type { Level, Profile } from "@/lib/tprm/exposure";
import { CHECKS, notRelevant, QUESTION, questionsFor, type Question } from "@/lib/tprm/questions";

// What the answers add up to. No database.

export type Answer = { a: "YES" | "PARTLY" | "NO" | "NA"; note?: string };
export type Answers = Record<string, Answer>;
export type Check = { result: "CLEAR" | "CONCERN"; note?: string; by?: string; at?: string };
export type Checks = Record<string, Check>;
/** An assessment as the rating sees it. `fixed` holds the questions whose problem has since been put right. */
export type Review = { profile: Profile; exposure: Level; answers: Answers; checks: Checks; fixed: string[] };

/** 0 fine, ½ partly, 1 not in place, null when it doesn't apply or wasn't answered. */
export function shortfall(q: Question, a: Answer | undefined): number | null {
  if (!a || a.a === "NA") return null;
  if (a.a === "PARTLY") return 0.5;
  return (a.a === "NO") === (q.good === "NO") ? 0 : 1;
}

export type AreaResult = { area: string; score: number; rationale: string[] };
/** How far each area falls short, out of 100. Something we wouldn't do without makes the whole area high. */
export function areaResults(r: Review): AreaResult[] {
  const by = new Map<string, { q: Question; miss: number }[]>();
  for (const q of questionsFor(r.profile, r.exposure)) {
    const miss = shortfall(q, r.answers[q.id]);
    if (miss !== null) by.set(q.area, [...(by.get(q.area) ?? []), { q, miss: r.fixed.includes(q.id) ? 0 : miss }]);
  }
  return [...by].map(([area, rows]) => {
    const total = rows.reduce((n, x) => n + x.q.weight, 0), raw = (rows.reduce((n, x) => n + x.q.weight * x.miss, 0) / total) * 100;
    const must = rows.some(x => x.q.weight === 3 && x.miss === 1), gaps = rows.filter(x => x.miss > 0).sort((a, b) => b.miss * b.q.weight - a.miss * a.q.weight), good = rows.length - gaps.length;
    return { area, score: Math.round(Math.max(5, raw, must ? 60 : 0)), rationale: [...gaps.map(x => `${x.q.gap}${x.miss < 1 ? " (partly in place)" : ""}.`), good === rows.length ? `All ${rows.length} answers were what we look for.` : `${good} of ${rows.length} answers were what we look for.`] };
  });
}

export type Gap = { questionId: string; area: string; text: string; partly: boolean; note?: string; severity: Level; fixInDays: number };
/** Every answer that falls short, as a problem someone could be asked to fix. The more harm they could do, the sooner. */
export function gapsOf(r: Review): Gap[] {
  const serious = r.exposure === "HIGH" || r.exposure === "CRITICAL", order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  return questionsFor(r.profile, r.exposure).flatMap(q => {
    const miss = shortfall(q, r.answers[q.id]);
    if (!miss) return [];
    const severity: Level = q.weight === 3 && miss === 1 ? (serious ? "HIGH" : "MEDIUM") : q.weight >= 2 && serious ? "MEDIUM" : q.weight === 3 ? "MEDIUM" : "LOW";
    return [{ questionId: q.id, area: q.area, text: q.gap, partly: miss < 1, note: r.answers[q.id].note, severity, fixInDays: { CRITICAL: 14, HIGH: 30, MEDIUM: 60, LOW: 90 }[severity] }];
  }).sort((a, b) => order[a.severity] - order[b.severity]);
}

export const unanswered = (p: Profile, exposure: Level, answers: Answers) => questionsFor(p, exposure).filter(q => !answers[q.id]);

export type Decision = "ACCEPTED" | "CONDITIONS" | "DECLINED";
/** What the answers point to. Someone still decides. */
export function suggestion(r: Review): { decision: Decision; why: string } {
  const gaps = gapsOf(r), high = gaps.filter(g => g.severity === "HIGH").length, worry = CHECKS.filter(c => r.checks[c.id]?.result === "CONCERN");
  if (r.answers["san-list"]?.a === "YES") return { decision: "DECLINED", why: "They say they're on a sanctions list." };
  if (high >= 4) return { decision: "DECLINED", why: `${high} things we wouldn't do without are missing.` };
  if (high || worry.length || gaps.some(g => g.severity === "MEDIUM")) return { decision: "CONDITIONS", why: [high && `${high} serious gap${high === 1 ? "" : "s"}`, gaps.length - high > 0 && `${gaps.length - high} ${high ? "smaller" : ""} gap${gaps.length - high === 1 ? "" : "s"}`.replace("  ", " "), worry.length && `a concern from our own checks`].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1").replace(/^./, c => c.toUpperCase()) + " to put right." };
  return { decision: "ACCEPTED", why: gaps.length ? "Only minor gaps." : "Nothing falls short." };
}

/** Answers that still fit, for starting the next review from the last one. */
export const carryOver = (p: Profile, exposure: Level, answers: Answers): Answers => Object.fromEntries(questionsFor(p, exposure).flatMap(q => (answers[q.id] && QUESTION.has(q.id) ? [[q.id, answers[q.id]]] : [])));
export { notRelevant };
