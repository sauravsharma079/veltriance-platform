import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { errorDetail } from "@/lib/errors";

// Totals across currencies, for overviews. A request, order or invoice always shows its own currency, and every limit,
// budget and approval compares amounts as they were written: nothing is ever decided on a converted figure.

export type Rates = { /** How much of each one US dollar buys. */ perUsd: Record<string, number>; asOf: Date };
/** What everyone starts with, for when no newer rate could be fetched yet. */
const BUILT_IN: Rates = { asOf: new Date("2026-12-31T00:00:00Z"), perUsd: { USD: 1, EUR: 0.94473, GBP: 0.78696, INR: 93.53, AUD: 1.5427, CAD: 1.4434, SGD: 1.3032, AED: 3.6725, JPY: 162.6, CHF: 0.87, ZAR: 18.0761, SAR: 3.75, CNY: 6.6665, HKD: 7.8432, NZD: 1.8728, SEK: 10.607, NOK: 10.0076, DKK: 7.0625, PLN: 4.2006, BRL: 5.7177, MXN: 20.03, MYR: 4.18, THB: 34.09, PHP: 64.275, IDR: 18522, KRW: 1328.35, TRY: 51.838, CZK: 23.15, HUF: 344.31, RON: 5.0534, ILS: 3.378 } };

/** Pure. Null when there's no rate for one of them, so it's left out rather than guessed. */
export function convert(amount: number, from: string, to: string, r: Rates): number | null {
  if (from === to) return amount;
  const a = r.perUsd[from], b = r.perUsd[to];
  return a > 0 && b > 0 ? (amount / a) * b : null;
}
/** Pure. Converted, and without cents that would only look exact. */
export const roughly = (n: number) => (Math.abs(n) >= 10 ? Math.round(n) : Math.round(n * 100) / 100);
/** Pure. Several currencies as one figure. Null when none of it could be converted. */
export function inOne(sums: { currency: string; amount: number }[], to: string, r: Rates): number | null {
  const all = sums.map(s => convert(s.amount, s.currency, to, r)).filter((n): n is number => n !== null);
  return all.length ? all.reduce((n, x) => n + x, 0) : null;
}

/** Pure. The same as one amount in the workspace's currency. What there's no rate for stays beside it, in its own. */
export function together(sums: { currency: string; amount: number }[], to: string, r: Rates): { currency: string; amount: number }[] {
  const one = inOne(sums, to, r);
  return [...(one === null ? [] : [{ currency: to, amount: one }]), ...sums.filter(s => convert(s.amount, s.currency, to, r) === null)];
}

const SOURCE = "https://api.frankfurter.dev/v2/rates?base=USD", DAY = 86_400_000;
/** Pure. Only real currencies, and only figures that make sense. */
export function readRates(answer: unknown): Rates | null {
  if (!Array.isArray(answer)) return null;
  const perUsd: Record<string, number> = { USD: 1 };
  let asOf = 0;
  for (const x of answer as { quote?: unknown; rate?: unknown; date?: unknown }[]) {
    if (typeof x?.quote !== "string" || !/^[A-Z]{3}$/.test(x.quote) || typeof x.rate !== "number" || !(x.rate > 0) || !Number.isFinite(x.rate)) continue;
    perUsd[x.quote] = x.rate; asOf = Math.max(asOf, Date.parse(String(x.date)) || 0);
  }
  return Object.keys(perUsd).length > 10 && asOf ? { perUsd, asOf: new Date(asOf) } : null;
}

/** Fetches today's rates. Only the list is asked for: nothing about the workspace is sent. */
export async function refreshRates(): Promise<Rates | null> {
  try {
    const res = await fetch(SOURCE, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    const fresh = res.ok ? readRates(await res.json()) : null;
    if (!fresh) return null;
    const known = Object.entries(fresh.perUsd).filter(([c]) => c in BUILT_IN.perUsd);
    await prisma.$transaction(known.map(([currency, perUsd]) => prisma.exchangeRate.upsert({ where: { currency }, create: { currency, perUsd, asOf: fresh.asOf }, update: { perUsd, asOf: fresh.asOf } })));
    return fresh;
  } catch (e) { console.error("[rates] not refreshed:", errorDetail(e)); return null; }
}

let asked = 0;
/** The latest rates on file. The daily run keeps them current; if it hasn't for a while, they're fetched here, at most once an hour. */
export const getRates = cache(async (): Promise<Rates> => {
  const rows = await prisma.exchangeRate.findMany().catch(() => []);
  const saved: Rates | null = rows.length ? { perUsd: { ...BUILT_IN.perUsd, ...Object.fromEntries(rows.map(r => [r.currency, r.perUsd])) }, asOf: new Date(Math.max(...rows.map(r => r.asOf.getTime()))) } : null;
  const old = !rows.length || Date.now() - Math.max(...rows.map(r => r.updatedAt.getTime())) > 2 * DAY;
  if (old && Date.now() - asked > 3_600_000) { asked = Date.now(); const fresh = await refreshRates(); if (fresh) return { ...fresh, perUsd: { ...BUILT_IN.perUsd, ...fresh.perUsd } }; }
  return saved ?? BUILT_IN;
});

/** What a workspace's totals are shown in, with the rates for it. */
export const showIn = cache(async (organizationId: string): Promise<{ currency: string; rates: Rates }> => {
  const [org, rates] = await Promise.all([prisma.organization.findUnique({ where: { id: organizationId }, select: { reportingCurrency: true } }), getRates()]);
  return { currency: org?.reportingCurrency ?? "USD", rates };
});

/** "Converted to US dollars at the rates of 2 Jan 2027." */
export const ratesNote = (to: string, r: Rates) => `Other currencies are converted to ${to} at the rates of ${r.asOf.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}.`;
