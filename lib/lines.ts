import { lastDay } from "@/lib/date-phrase";
import { day } from "@/lib/format";

// What goods and services have in common and where they part. Goods arrive, once, somewhere. A service runs from one day to
// another, is charged by time or as one fixed price, and is finished when someone says the work is done.

export type Kind = "goods" | "services" | "both";
type Typed = { itemType?: string | null };
type Dated = { startDate?: Date | string | null; endDate?: Date | string | null };
type Counted = { pricingType?: string | null; unit?: string | null; quantity: unknown };

export const isService = (l: Typed) => l.itemType === "SERVICES";
export function kindOf(lines: Typed[]): Kind {
  const n = lines.filter(isService).length;
  return n === 0 ? "goods" : n === lines.length ? "services" : "both";
}

// ─── How it's charged ────────────────────────────────────────────────────────

/** The ways a service is usually charged. Anything else names its own unit. */
export const CHARGES = [
  { key: "fixed", label: "One fixed price", unit: null }, { key: "hours", label: "By the hour", unit: "hour" }, { key: "days", label: "By the day", unit: "day" },
  { key: "weeks", label: "By the week", unit: "week" }, { key: "months", label: "By the month", unit: "month" }, { key: "other", label: "Another way", unit: null },
] as const;
export type Charge = (typeof CHARGES)[number]["key"];
/** Units come from people, catalogues and lists, so "Hour", "hrs" and "hours" are all the same one. */
export function chargeFor(fixed: boolean, unit: string | null | undefined): Charge {
  if (fixed) return "fixed";
  const u = (unit ?? "").trim().toLowerCase();
  return /^(h|hrs?|hours?)$/.test(u) ? "hours" : /^days?$/.test(u) ? "days" : /^(wks?|weeks?)$/.test(u) ? "weeks" : /^(mos?|mths?|months?)$/.test(u) ? "months" : "other";
}

/** "6 months", "1 month", "10 kg", "Fixed price". */
export function howMuch(l: Counted): string {
  if (l.pricingType === "AMOUNT") return "Fixed price";
  const n = Number(l.quantity), c = chargeFor(false, l.unit), unit = c === "other" ? l.unit : n === 1 ? c.slice(0, -1) : c;
  return `${n}${unit ? ` ${unit}` : ""}`;
}

// ─── When it runs ────────────────────────────────────────────────────────────

const date = (d: Date | string | null | undefined) => (d ? new Date(d) : null);
/** "1 Feb to 31 Jul 2027" */
export function periodOf(l: Dated): string | null {
  const from = date(l.startDate), to = date(l.endDate);
  if (from && to) return from.getTime() === to.getTime() ? day(from) : from.getUTCFullYear() === to.getUTCFullYear() ? `${day(from).replace(/ \d{4}$/, "")} to ${day(to)}` : `${day(from)} to ${day(to)}`;
  return from ? `From ${day(from)}` : to ? `Until ${day(to)}` : null;
}
/** Six months of something that starts on 1 February ends on 31 July. Hours and days may be spread out, so they don't say. */
export function endFrom(start: Date | null | undefined, quantity: number | null | undefined, unit: string | null | undefined): Date | null {
  const c = chargeFor(false, unit);
  return start && quantity && Number.isInteger(quantity) && quantity <= 600 && (c === "weeks" || c === "months") ? lastDay(start, { n: quantity, unit: c === "weeks" ? "week" : "month" }) : null;
}
const latest = (lines: (Typed & Dated)[]) => lines.filter(isService).map(l => date(l.endDate)).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
/** When an order should be finished. Goods are due when they were asked for, and work when it ends. */
export function dueDate(neededBy: Date | null | undefined, lines: (Typed & Dated)[]): Date | null {
  return kindOf(lines) === "services" ? latest(lines) ?? neededBy ?? null : neededBy ?? null;
}
/** Once the goods on an order have arrived, what's left is due when the work ends. Null when nothing changes. */
export function dueAfterGoods(lines: (Typed & Dated & { quantity: unknown; receivedQty: unknown })[], due: Date | null): Date | null {
  const open = lines.filter(l => Number(l.receivedQty) < Number(l.quantity)), end = latest(open);
  return kindOf(lines) === "both" && open.length > 0 && kindOf(open) === "services" && end && (!due || end > due) ? end : null;
}
/** The first day any of the work starts, for people who need to know when to be ready. */
export const firstStart = (lines: (Typed & Dated)[]) => lines.filter(isService).map(l => date(l.startDate)).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

// ─── How far along it is ─────────────────────────────────────────────────────

/** "3 of 10 delivered", "2 of 6 months done", "50% done". */
export function progressOf(l: Typed & Dated & Counted & { received: number }, now = new Date()): string {
  const ordered = Number(l.quantity), left = ordered - l.received, starts = date(l.startDate);
  if (!isService(l)) return left <= 0 ? "All delivered" : l.received > 0 ? `${l.received} of ${ordered} delivered` : "Not delivered yet";
  if (left <= 0) return "Done";
  if (l.received > 0) return l.pricingType === "AMOUNT" ? `${Math.round((l.received / ordered) * 100)}% done` : `${l.received} of ${howMuch(l)} done`;
  return starts && starts > now ? "Not started yet" : "Not done yet";
}
/** What a line says about itself to whoever has to deliver it: which part it is, and for a service when it runs and what it includes. */
export const termsOf = (l: Typed & Dated & { scope?: string | null; partNumber?: string | null }): string[] =>
  [l.partNumber && `Part number ${l.partNumber}`, ...(isService(l) ? [periodOf(l), l.scope] : [])].filter((x): x is string => !!x);

/** The item on a request that an order or quote line came from, for what a quote doesn't carry. */
export function fromRequest<T extends { description: string }>(lines: T[] | null | undefined, description: string): T | null {
  return lines?.find(l => l.description.trim().toLowerCase() === description.trim().toLowerCase()) ?? null;
}

/**
 * The part number a request gives for an item being ordered from this supplier. Nothing when two items of that name have
 * different numbers, or when the number is another supplier's: no part number is better than the wrong one.
 */
export function partFrom(lines: { description: string; partNumber?: string | null; supplierId?: string | null }[] | null | undefined, description: string, supplierId?: string | null): string | null {
  const same = (lines ?? []).filter(l => l.description.trim().toLowerCase() === description.trim().toLowerCase()), numbers = new Set(same.map(l => (l.supplierId && supplierId && l.supplierId !== supplierId ? null : l.partNumber?.trim() || null)));
  return numbers.size === 1 ? [...numbers][0] : null;
}

/** Lines are saved in one go, so each is given a moment of its own. That's what brings them back in the order they were entered. */
export function inOrder<T>(lines: T[]): (T & { createdAt: Date })[] {
  const last = Date.now();
  return lines.map((l, i) => ({ ...l, createdAt: new Date(last - lines.length + 1 + i) }));
}
export const LINE_ORDER = [{ createdAt: "asc" as const }, { id: "asc" as const }];
