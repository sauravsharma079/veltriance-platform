import { requirementsFor, SUPPORTED_COUNTRIES } from "@/lib/onboarding-requirements";
import { validateTaxOrBankField } from "@/lib/validators";

// Where the money for one of a supplier's sites goes. No database, so the forms and the server agree.

/** What an account is made of, whichever country it's in. */
export type Details = { country: string; holder: string; bankName: string; number: string; routing: string | null; swift: string | null };
/** The same as people fill it in: a field for each thing the bank's country uses. */
export type BankForm = Record<string, string>;

const NUMBER = ["accountNumber", "iban"], ROUTING = ["ifscCode", "routingNumber", "bsb"];
const tight = (v: string) => v.replace(/[\s-]+/g, "").toUpperCase();

/** The country whose bank details to ask for: the site's if we know how accounts look there, otherwise the supplier's. */
export const bankCountry = (...from: (string | null | undefined)[]) => from.find(c => c && SUPPORTED_COUNTRIES.includes(c)) ?? "Other";

/** Pure: a filled-in form as an account, or what's wrong with it. */
export function readBank(form: unknown): { ok: true; details: Details } | { ok: false; error: string } {
  const f = (form && typeof form === "object" ? form : {}) as Record<string, unknown>, at = (k: string) => (typeof f[k] === "string" ? (f[k] as string).trim().slice(0, 200) : "");
  const country = at("country");
  if (!SUPPORTED_COUNTRIES.includes(country)) return { ok: false, error: "Choose the country the bank is in" };
  if (!at("holder")) return { ok: false, error: "Enter the account holder's name" };
  const fields = requirementsFor(country).bankFields;
  for (const x of fields) {
    const v = at(x.key);
    if (!v) return { ok: false, error: `Enter the ${x.label.replace(/\b[A-Z](?=[a-z])/g, c => c.toLowerCase())}` };
    const r = x.validator ? validateTaxOrBankField(x.validator, v) : { valid: true };
    if (!r.valid) return { ok: false, error: (r as { message?: string }).message ?? `Check the ${x.label}` };
  }
  const one = (keys: string[]) => { const k = fields.find(x => keys.includes(x.key))?.key; return k ? tight(at(k)) : null; };
  return { ok: true, details: { country, holder: at("holder"), bankName: at("bankName"), number: one(NUMBER)!, routing: one(ROUTING), swift: one(["swiftCode"]) } };
}

/** Pure: an account back as a form. */
export function bankForm(d: Details): BankForm {
  const keys = requirementsFor(d.country).bankFields.map(x => x.key), put = (from: string[], v: string | null) => { const k = keys.find(x => from.includes(x)); return k ? { [k]: v ?? "" } : {}; };
  return { country: d.country, holder: d.holder, bankName: d.bankName, ...put(NUMBER, d.number), ...put(ROUTING, d.routing), ...put(["swiftCode"], d.swift) };
}
/** Pure: every detail with the name its country gives it, to read out over the phone. */
export function bankLines(d: Details): [string, string][] {
  const f = bankForm(d);
  return [["Account holder", d.holder], ...requirementsFor(d.country).bankFields.map(x => [x.label, f[x.key] ?? ""] as [string, string]), ["Country", d.country]].filter((x): x is [string, string] => !!x[1]);
}
export const sameBank = (a: Details, b: Details) => (["country", "holder", "bankName", "number", "routing", "swift"] as const).every(k => (a[k] ?? "") === (b[k] ?? ""));
/** How an account is named everywhere except where someone has asked to see all of it. */
export const accountText = (a: { name?: string | null; bankName?: string | null; number: string }) => `${a.name ?? a.bankName ?? "Account"}, ending ${a.number.slice(-4)}`;

// ─── Who may approve one ─────────────────────────────────────────────────────

const RECENT = 30 * 86_400_000;
type Moved = { status: string; contactChangedById: string | null; contactChangedAt: Date | null };
/** Pure: why this person can't approve an account, or null if they can. Whoever could have put their own account there can't, even when nobody else is left. */
export function approveProblem(a: { enteredById: string | null; createdAt: Date }, s: Moved, actorId: string): string | null {
  if (a.enteredById === actorId) return "You entered this account, so someone else in Procurement or an Admin has to approve it";
  const through = s.contactChangedById === actorId && !!s.contactChangedAt && a.createdAt >= s.contactChangedAt && (s.status === "PENDING_APPROVAL" || a.createdAt.getTime() - s.contactChangedAt.getTime() < RECENT);
  return through ? "You changed this supplier's contact email shortly before this account came in, so someone else in Procurement or an Admin has to approve it" : null;
}

// ─── Where an invoice is paid ────────────────────────────────────────────────

type PaySite = { id: string; name: string; isMain: boolean; takesOrders: boolean; getsPaid: boolean; active: boolean };

/**
 * Pure: which site an invoice is from when nobody says. It's the one that had the order, unless that one isn't paid itself and
 * the supplier has a single accounts office, which is a site that's paid but takes no orders.
 */
export function billedBy<T extends PaySite>(sites: T[], orderSiteId: string | null | undefined): T | null {
  const from = sites.find(s => s.id === orderSiteId) ?? null;
  if (!from || from.getsPaid) return from;
  const offices = sites.filter(s => s.active && s.getsPaid && !s.takesOrders && !s.isMain);
  return offices.length === 1 ? offices[0] : from;
}

export type Account = { id: string; text: string };
/** Where the money goes. `hold` means nowhere yet, and `none` that we were never told the supplier's account, which isn't ours to insist on. */
export type Payee = { kind: "account"; account: Account; site: string | null; waiting: boolean } | { kind: "hold"; site: string; waiting: boolean } | { kind: "none" };

/** Pure: a site that's paid itself is paid into its approved account and nowhere else. Every other site's money goes to the supplier's own account. */
export function payee(main: Account | null, site: (PaySite & { approved: Account | null; waiting: boolean }) | null): Payee {
  if (site?.getsPaid && !site.isMain) return site.approved ? { kind: "account", account: site.approved, site: site.name, waiting: site.waiting } : { kind: "hold", site: site.name, waiting: site.waiting };
  return main ? { kind: "account", account: main, site: null, waiting: false } : { kind: "none" };
}
export const holdText = (p: { site: string; waiting: boolean }) => `${p.site} is paid into its own account, and ${p.waiting ? "the one entered hasn't been approved yet" : "none has been entered yet"}.`;
