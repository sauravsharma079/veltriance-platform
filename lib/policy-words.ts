import { money } from "@/lib/format";

// What the Policies page says. No database, so the browser can use it too. Each sentence has to agree with lib/policy.ts.

export const POLICIES = {
  AUTO_APPROVE: { title: "Approve small purchases straight away", about: "No one has to approve them. Anything without a price or a supplier, from a high-risk supplier, over budget, marked as an exception, flagged as a split purchase or in a category listed below still goes to a person." },
  REQUIRE_SOURCING: { title: "Ask suppliers to quote", about: "Larger purchases go out for quotes first. Approvers are asked once a supplier is chosen, so they see the real price." },
  REQUIRE_CONTRACT: { title: "Sign a contract first", about: "Once approved, the order waits until the supplier has a signed contract. A draft contract is started for Procurement. Suppliers who already have an active one are covered." },
  SPLIT_ORDER: { title: "Catch split purchases", about: "Several smaller requests from one person, in the same category or from the same supplier, that together pass a limit. They're flagged and Procurement approves them." },
  CATEGORY_STEP: { title: "Always ask someone about a category", about: "Adds an approval to every request in the category, unless its approval rule already asks them." },
} as const;
export type PolicyType = keyof typeof POLICIES;
export const POLICY_TYPES = Object.keys(POLICIES) as PolicyType[];
export const ASKED = { PROCUREMENT: "Procurement", FINANCE: "an Admin", DIRECTOR: "Procurement, as director approval" } as const;

export type PolicyParams = {
  currency?: string; categories?: string[]; maxAmount?: number; requirePreferredSupplier?: boolean; minAmount?: number; exemptIfContracted?: boolean;
  thresholdAmount?: number; windowDays?: number; stepType?: keyof typeof ASKED;
};
const either = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} or ${l[l.length - 1]}`);

/** Pure. The rule as one sentence. */
export function policySentence(type: string, p: PolicyParams): string {
  const sum = (n = 0) => (p.currency ? money(n, p.currency) : n.toLocaleString("en-GB")), of = p.categories?.length ? ` for ${either(p.categories)}` : "";
  switch (type) {
    case "AUTO_APPROVE": return `Requests${of} up to ${sum(p.maxAmount)} are approved if every supplier is ${p.requirePreferredSupplier === false ? "approved" : "a preferred supplier"}.`;
    case "REQUIRE_SOURCING": return `Requests${of} of ${sum(p.minAmount)} or more go out for quotes${p.exemptIfContracted === false ? "" : ", unless every supplier on them has a contract"}.`;
    case "REQUIRE_CONTRACT": return `Requests${of} of ${sum(p.minAmount)} or more need a signed contract before they're ordered.`;
    case "SPLIT_ORDER": return `Requests under ${sum(p.thresholdAmount)} that add up to it within ${p.windowDays ?? 30} days are flagged.`;
    case "CATEGORY_STEP": return `Requests${of} also need ${ASKED[p.stepType ?? "PROCUREMENT"]}.`;
    default: return "";
  }
}
