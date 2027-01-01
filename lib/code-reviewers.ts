import { z } from "zod";

// Who looks at spending on a code. A cost centre, an account or a whole chart can each name people or approval groups for
// a finance approval, a legal review and a procurement review. A request that uses the code is sent to them.

export const REVIEWS = {
  finance: { label: "Finance approver", step: "Finance approval", stepType: "FINANCE" },
  legal: { label: "Legal review", step: "Legal review", stepType: "CUSTOM" },
  procurement: { label: "Procurement review", step: "Procurement review", stepType: "PROCUREMENT" },
} as const;
export type ReviewKey = keyof typeof REVIEWS;
export const REVIEW_KEYS = Object.keys(REVIEWS) as ReviewKey[];

const ids = z.array(z.string().min(1).max(64)).max(20, "Name at most 20 in one review").default([]).transform(v => [...new Set(v)]);
const named = z.object({ users: ids, groups: ids });
export const reviewersSchema = z.object({ finance: named.optional(), legal: named.optional(), procurement: named.optional() });
export type Named = { users: string[]; groups: string[] };
export type Reviewers = Partial<Record<ReviewKey, Named>>;

/** Only the reviews somebody is named for. Null when there are none, which is how it's saved. */
export function tidy(r: Reviewers | null | undefined): Reviewers | null {
  const out = Object.fromEntries(REVIEW_KEYS.flatMap(k => { const n = r?.[k]; return n && n.users.length + n.groups.length > 0 ? [[k, n]] : []; })) as Reviewers;
  return Object.keys(out).length ? out : null;
}
export function readReviewers(saved: unknown): Reviewers | null { const p = reviewersSchema.safeParse(saved); return p.success ? tidy(p.data as Reviewers) : null; }

/** Everyone and every group named, to check they belong to the workspace. */
export const namedIn = (r: Reviewers | null | undefined) => ({ users: Object.values(r ?? {}).flatMap(x => x.users), groups: Object.values(r ?? {}).flatMap(x => x.groups) });

export type Used = { /** What the code is called, for telling two reviews of one kind apart. */ name: string; reviewers: unknown };
export type Review = { key: ReviewKey; who: Named; codes: string[] };
/** Pure. The reviews a request needs because of the codes on it. Codes with the same reviewers share one. */
export function reviewsFor(used: Used[]): Review[] {
  const out: Review[] = [];
  for (const u of used) {
    const r = readReviewers(u.reviewers);
    for (const key of REVIEW_KEYS) {
      const who = r?.[key];
      if (!who) continue;
      const same = (n: Named) => JSON.stringify([[...n.users].sort(), [...n.groups].sort()]), known = out.find(x => x.key === key && same(x.who) === same(who));
      if (!known) out.push({ key, who, codes: [u.name] }); else if (!known.codes.includes(u.name)) known.codes.push(u.name);
    }
  }
  return out;
}
