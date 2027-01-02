import type { ApprovalStepDef } from "@/lib/approval-matrix";
import { money } from "@/lib/format";

// What happens to a request no rule or policy of the workspace's own speaks for. No database, so the settings pages and the
// assistant describe it with the numbers it's really decided by.

/** What counts as more than small, and as large. Round sums for each currency, because amounts are never converted. */
const LIMITS: Record<string, [number, number]> = {
  INR: [100_000, 1_000_000], PKR: [300_000, 3_000_000], BDT: [300_000, 3_000_000], LKR: [500_000, 5_000_000], NPR: [200_000, 2_000_000],
  AED: [20_000, 100_000], SAR: [20_000, 100_000], QAR: [20_000, 100_000], ILS: [20_000, 100_000], MYR: [20_000, 100_000], PLN: [20_000, 100_000], BRL: [25_000, 125_000],
  CNY: [30_000, 150_000], HKD: [40_000, 200_000], SEK: [50_000, 250_000], NOK: [50_000, 250_000], DKK: [30_000, 150_000], ZAR: [50_000, 250_000], MXN: [80_000, 400_000],
  THB: [150_000, 750_000], TWD: [150_000, 750_000], TRY: [150_000, 750_000], PHP: [250_000, 1_000_000], EGP: [200_000, 1_000_000], CZK: [100_000, 500_000],
  JPY: [500_000, 2_500_000], HUF: [1_500_000, 7_500_000], KES: [500_000, 2_500_000], NGN: [5_000_000, 25_000_000],
  KRW: [5_000_000, 25_000_000], IDR: [50_000_000, 250_000_000], VND: [100_000_000, 500_000_000],
};
export function limitsFor(currency: string | null | undefined): { small: number; large: number } {
  const [small, large] = LIMITS[(currency ?? "").trim().toUpperCase()] ?? [5_000, 25_000];
  return { small, large };
}

const step = (stepType: ApprovalStepDef["stepType"], sequence: number): ApprovalStepDef => ({ stepType, stepLabel: null, sequence, assignedUserId: null, approverUserIds: [], approverMode: "ANY" });
/** The requester's manager always looks first. The more it costs, the more people look after them. */
export function defaultSteps(amount: number, currency: string): ApprovalStepDef[] {
  const { small, large } = limitsFor(currency);
  return [step("MANAGER", 1), ...(amount >= small ? [step("PROCUREMENT", 2)] : []), ...(amount >= large ? [step("FINANCE", 3)] : [])];
}
export function defaultRouteWords(currency: string): string {
  const { small, large } = limitsFor(currency);
  return `Below ${money(small, currency)}, the requester's manager approves. From ${money(small, currency)}, their manager and then Procurement. From ${money(large, currency)}, an Admin approves last, for Finance.`;
}

/** Someone other than the manager decides, and they don't know what it's for unless the request says so. */
export const needsReason = (total: number, currency: string | null | undefined): boolean => total >= limitsFor(currency).small;

/** Work this large is agreed in writing first, unless the workspace has a contract policy of its own, even one that's off. */
export const contractByDefault = (services: number, currency: string): boolean => services >= limitsFor(currency).large;
export const DEFAULT_CONTRACT = "Large services";
