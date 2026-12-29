// A new workspace starts on a trial: plan "TRIAL" with an end date. It ends by itself unless the licence is extended or upgraded.
export const TRIAL_PLAN = "TRIAL";
export const TRIAL_DAYS = 14;
const DAY = 24 * 60 * 60 * 1000;

export const trialEnd = (from = new Date()) => new Date(from.getTime() + TRIAL_DAYS * DAY);

type Licence = { plan: string; licenseExpiresAt: Date | null };

/** Days left counting today, or null when this isn't a running trial. */
export function trialDaysLeft(org: Licence, now = new Date()): number | null {
  if (org.plan !== TRIAL_PLAN || !org.licenseExpiresAt) return null;
  const left = org.licenseExpiresAt.getTime() - now.getTime();
  return left <= 0 ? null : Math.ceil(left / DAY);
}

/** Upgrading a trial must say when the new licence ends, or a paying customer would be locked out on the trial's end date. */
export const upgradeNeedsEndDate = (currentPlan: string, newPlan: string | undefined, endDateGiven: boolean) =>
  currentPlan === TRIAL_PLAN && newPlan !== undefined && newPlan !== TRIAL_PLAN && !endDateGiven;
