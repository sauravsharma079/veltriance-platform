/** Each currency as it's written at home: ₹7,20,000, and $720,000 rather than US$720,000. */
const locale = (currency: string) => (currency === "INR" ? "en-IN" : currency === "USD" ? "en-US" : "en-GB");

/** ₹7,20,000 — for amounts people decide on. */
export function money(n: number, currency: string): string {
  try { return new Intl.NumberFormat(locale(currency), { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n); }
  catch { return `${currency} ${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`; }
}

/** $25,936 — for totals that may have been converted, where cents would claim more than we know. Small ones keep them. */
export const whole = (n: number, currency: string) => money(Math.abs(n) >= 100 ? Math.round(n) : n, currency);

/** ₹7.2L — for overviews. The minimum is spelled out because some Node versions otherwise write ₹1.0L for ₹1L. */
export function moneyShort(n: number, currency: string): string {
  if (Math.abs(n) < 999.5) return whole(n, currency);
  try { return new Intl.NumberFormat(locale(currency), { style: "currency", currency, notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(n); }
  catch { return `${currency} ${Math.round(n).toLocaleString("en-GB")}`; }
}

/** How long ago, without the "ago": "just now", "3 hours", "12 days". */
export function age(d: Date, now = new Date()): string {
  const h = Math.floor((now.getTime() - d.getTime()) / 3_600_000);
  if (h < 1) return "just now";
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"}`;
  const days = Math.floor(h / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}
export const ago = (d: Date, now = new Date()) => { const a = age(d, now); return a === "just now" ? a : `${a} ago`; };

/** "Corelink's", and "Nova Systems'" for a name that already ends in s. */
export const whose = (name: string) => `${name}'${/s$/i.test(name) ? "" : "s"}`;

export const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
