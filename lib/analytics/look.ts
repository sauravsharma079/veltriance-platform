import { day } from "@/lib/format";
import type { Block, Report, Shade, Unit } from "@/lib/analytics/types";

// Colours for files, which can't read globals.css. These are the same values as the tokens there; change both together.
export const C = { brand: "1F5FAE", soft: "EFF5FC", tint: "DDE9F7", ink: "1D2B47", text: "374151", quiet: "6B7280", line: "E5E7EB", faint: "F3F4F6", white: "FFFFFF", ordered: "1F5FAE", asked: "4A9BD6", pale: "A9C6E8", good: "1C7350", waiting: "D97706", bad: "B91C1C", grey: "9CA3AF", sky: "D9E9F8" } as const;
export const SHADES: Record<Shade, string> = { main: C.ordered, pale: C.pale, good: C.good, waiting: C.waiting, bad: C.bad, quiet: C.grey };
export const HEAT = ["F9FAFB", "DCE9F7", "B5D0ED", "85B0DE", "3672B6", "184C8C"];
/** How strong a cell is, from 0 (nothing) to 5. */
export const heatStep = (v: number, top: number) => (v <= 0 ? 0 : Math.min(5, Math.max(1, Math.ceil((v / top) * 5))));
/** With one series the strong blue is used, so a lone column never looks like the lighter half of a pair. */
export const seriesColour = (b: Block, i: number) => (b.kind === "lines" ? [C.ordered, C.asked][i] : "series" in b && b.series.length > 1 ? [C.asked, C.ordered][i] : C.ordered);

export const heading = (r: Report) => `${day(r.from)} to ${day(r.to)}, in ${r.currency}`;
export const narrowed = (r: Report) => r.filters.map(f => `${f.label}: ${f.value}`).join("  ·  ");
export const leftOut = (r: Report) => [r.converted, r.otherCurrencies ? `${r.otherCurrencies === 1 ? "1 record is" : `${r.otherCurrencies} records are`} in a currency there is no rate for, and left out of the sums.` : null].filter(Boolean).join(" ");
/** "acme-analytics-2027-01-02.xlsx" */
export const fileName = (r: Report, ending: string) => `${r.company.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "company"}-analytics-${r.to.getFullYear()}-${String(r.to.getMonth() + 1).padStart(2, "0")}-${String(r.to.getDate()).padStart(2, "0")}.${ending}`;

/** How Office should write a number. Rupees are grouped in lakhs and crores. */
export function numberFormat(unit: Unit, currency: string, decimals = false): string {
  if (unit === "percent") return "0%";
  if (unit === "days") return "0.0";
  if (unit === "count") return "#,##0";
  let sign = `${currency} `, places = 2;
  try { const f = new Intl.NumberFormat(currency === "USD" ? "en-US" : "en-GB", { style: "currency", currency }), p = f.formatToParts(1), at = p.findIndex(x => x.type === "integer"); sign = p.slice(0, at).map(x => x.value).join("").replace(/"/g, ""); places = f.resolvedOptions().maximumFractionDigits ?? 2; } catch { /* an unknown code is written as it is */ }
  const end = decimals && places ? `.${"0".repeat(places)}` : "", q = `"${sign}"`;
  return currency === "INR" ? `[>=10000000]${q}##\\,##\\,##\\,##0${end};[>=100000]${q}##\\,##\\,##0${end};${q}#,##0${end}` : `${q}#,##0${end}`;
}
/** Shares are kept as fractions in files, so that 42% behaves as 42%. */
export const stored = (v: number | null, unit: Unit) => (v === null ? null : unit === "percent" ? v / 100 : Math.round(v * 100) / 100);

/** A block as rows and columns, for tables and for the sheet behind a chart. */
export function grid(b: Block): { first: string; heads: string[]; rows: { label: string; values: (number | null)[]; note?: string }[]; notes: string | null } {
  const word = { money: "Amount", count: "Number", days: "Days", percent: "Share" }[b.unit];
  if (b.kind === "heat") return { first: "", heads: b.columns, rows: b.rows, notes: null };
  if (b.kind === "columns" || b.kind === "lines") return { first: b.kind === "lines" ? "Week of" : "", heads: b.series, rows: b.rows, notes: null };
  const total = b.kind === "parts" ? b.rows.reduce((n, r) => n + r.value, 0) : 0, rows = b.rows.map(r => ({ label: r.label, values: [r.value], note: "note" in r && r.note ? r.note : total ? `${Math.round((r.value / total) * 100)}%` : undefined }));
  return { first: "", heads: [word], rows, notes: rows.some(r => r.note) ? (rows.every(r => !r.note || r.note.endsWith("%")) ? "Share" : "From") : null };
}
