import type { Tone } from "@/lib/requisition-status";
import { trialDaysLeft, TRIAL_PLAN } from "@/lib/trial";

/** How a workspace's licence stands, most urgent first when sorted by rank. */
export function licenceStatus(org: { plan: string; licenseExpiresAt: Date | null }, now = new Date()): { label: string; tone: Tone; rank: number } {
  const over = !!org.licenseExpiresAt && org.licenseExpiresAt.getTime() <= now.getTime();
  const left = trialDaysLeft(org, now);
  if (org.plan === TRIAL_PLAN) return over ? { label: "Trial ended", tone: "bad", rank: 1 } : { label: left === null ? "Trial, no end date" : left === 1 ? "Trial, last day" : `Trial, ${left} days left`, tone: "waiting", rank: 2 };
  if (over) return { label: "Expired", tone: "bad", rank: 0 };
  return { label: "Active", tone: "good", rank: 3 };
}

/** Two more weeks, counted from today if the trial has already ended. */
export const extendedTrial = (end: Date | null, now = new Date()) => new Date(Math.max(end?.getTime() ?? 0, now.getTime()) + 14 * 86_400_000);

/** A date on its own means that whole day is included. */
export const licenceEnd = (given: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(given) ? `${given}T23:59:59.999Z` : given);
