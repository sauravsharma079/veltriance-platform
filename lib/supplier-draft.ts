// A supplier being added: what was said about them, and what will happen next. No database and no AI.

export type SupplierDraft = { name: string; contactName: string; contactEmail: string; contactPhone: string; website: string; country: string; city: string; category: string; businessJustification: string };
export const EMPTY_SUPPLIER: SupplierDraft = { name: "", contactName: "", contactEmail: "", contactPhone: "", website: "", country: "", city: "", category: "", businessJustification: "" };
export type SupplierHeard = { [K in keyof SupplierDraft]?: string | null } & { /** Fields they asked to take out. */ remove?: string[] | null };

const EMAIL = /[^\s@<>(),;:"']+@[^\s@<>(),;:"']+\.[a-z]{2,}/i, SITE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|co|org|net|io|biz|de|uk|au|sg|ai|tech|shop)(?:\.[a-z]{2})?\b(?:\/\S*)?/i;
const PHONE = /(?:\+|\b)\d[\d\s().-]{7,}\d\b/;
const digits = (x: string) => x.replace(/\D/g, "");

// Addresses anyone can have, so sharing one doesn't make two people colleagues.
const PUBLIC_MAIL = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|aol|proton|protonmail|rediffmail|zoho|gmx|web)\./;

const NOT_A_NAME = /^(?:a|an|the|new|this|that|these|those|them|they|him|her|it|us|me|my|our|your|their|his|both|all|some|someone|somebody|one|two|more|another|other|suppliers?|vendors?|company|companies|people)$/i;
/** A name in a bare request, like "need to get acme onboarded asap", however it's typed. */
export function askedFor(text: string): string | null {
  const m = text.match(/\bget\s+(\S+)\s+(?:onboarded|added|approved|registered|set up)\b/i) ?? text.match(/\b(?:onboard|add|register|set up)\s+([^\s.,;!?]+)(?=\s*(?:$|[.,;!?]|asap\b|please\b|today\b|now\b|urgently\b|as (?:a|our)\b|to our\b))/i);
  const name = m?.[1].replace(/^["']|["'.,]+$/g, "") ?? "";
  return name.length > 1 && !NOT_A_NAME.test(name) && !name.includes("@") ? name[0].toUpperCase() + name.slice(1) : null;
}

/** Addresses in the text other than the one chosen and the writer's own company's. If there are any, a person has to say which is right. */
export function otherEmails(text: string, chosen: string, ownEmail: string): string[] {
  const at = (x: string) => x.toLowerCase().split("@")[1] ?? "", ours = PUBLIC_MAIL.test(at(ownEmail)) ? "" : at(ownEmail);
  const all = [...text.matchAll(new RegExp(EMAIL.source, "gi"))].map(m => m[0].toLowerCase().replace(/\.+$/, ""));
  return [...new Set(all)].filter(x => x !== chosen.toLowerCase() && (!ours || at(x) !== ours)).slice(0, 5);
}

/** Reads what it can without AI. Finds less, but never makes anything up. */
export function hearSupplier(text: string, countries: string[], categories: string[]): SupplierHeard {
  const email = text.match(EMAIL)?.[0].replace(/\.+$/, "") ?? null, rest = email ? text.replace(email, " ") : text, low = text.toLowerCase();
  const label = (words: string) => text.match(new RegExp(`(?:^|\\n)\\s*(?:${words})\\s*[:=-]\\s*([^\\n]+)`, "i"))?.[1].trim() ?? null;
  const named = rest.match(/\b(?:add|onboard|invite|register|called|named|with|from|use|supplier|vendor)\s+(?:a |the |new |supplier |vendor )*([A-Z0-9][\w&.'’-]*(?:\s+(?:&|and|of|[A-Z0-9][\w&.'’-]*))*)/)?.[1];
  const first = text.trim().split(/[\n,;]/)[0].trim();
  return {
    name: (label("company(?: name)?|name|supplier|vendor") ?? named ?? askedFor(text) ?? (/^[A-Z0-9]/.test(first) && first.split(/\s+/).length <= 6 && !EMAIL.test(first) ? first : null))?.replace(/[.,\s]+$/, "") ?? null,
    contactName: label("contact(?: name| person)?") , contactEmail: email, contactPhone: rest.match(PHONE)?.[0].trim() ?? null, website: rest.match(SITE)?.[0] ?? null,
    country: countries.find(c => c !== "Other" && low.includes(c.toLowerCase())) ?? null, city: label("city"), category: categories.find(c => low.includes(c.toLowerCase())) ?? null,
    businessJustification: text.match(/\b(?:because|for)\s+((?:the|our|my|a|an|new|we)\s[^.\n]+)/i)?.[1].trim() ?? null,
  };
}

/** Adds what was heard to what's already filled in. Contact details count only if they were really written: a made-up address would send the link to a stranger. `ownEmail` is whoever is writing: a contact at their own company is a colleague's signature, not the supplier. */
export function mergeSupplier(d: SupplierDraft, h: SupplierHeard, text: string, countries: string[], categories: string[], ownEmail = ""): SupplierDraft {
  const at = (x?: string | null) => x?.trim().toLowerCase().split("@")[1] ?? "", ours = at(ownEmail);
  if (ours && !PUBLIC_MAIL.test(ours) && at(h.contactEmail) === ours) h = { ...h, contactName: null, contactEmail: null, contactPhone: null };
  const next = { ...d }, low = text.toLowerCase(), put = (k: keyof SupplierDraft, v: string | null | undefined, max = 200) => { const x = v?.trim(); if (x) next[k] = x.slice(0, max); };
  // Taken out first, so a new value given in the same breath still counts. A supplier always keeps its name.
  for (const k of h.remove ?? []) if (k !== "name" && Object.hasOwn(next, k)) next[k as keyof SupplierDraft] = "";
  put("name", h.name); put("contactName", h.contactName); put("city", h.city); put("businessJustification", h.businessJustification, 2000);
  const mail = h.contactEmail?.trim().toLowerCase();
  if (mail && low.includes(mail) && EMAIL.test(mail)) put("contactEmail", mail);
  if (h.contactPhone && digits(h.contactPhone).length >= 7 && digits(text).includes(digits(h.contactPhone))) put("contactPhone", h.contactPhone, 50);
  if (h.website && low.includes(h.website.trim().toLowerCase().replace(/^https?:\/\/(www\.)?|\/$/g, ""))) put("website", h.website);
  if (h.country?.trim()) put("country", countries.find(c => c.toLowerCase() === h.country!.trim().toLowerCase()) ?? "Other");
  if (h.category?.trim()) { const c = categories.find(x => x.toLowerCase() === h.category!.trim().toLowerCase()); if (c || categories.length === 0) put("category", c ?? h.category); }
  return next;
}

export type Next = { title: string; detail?: string };
/** What happens after they're added, following this workspace's own rules. */
export function nextSteps(o: { name: string; email: string; buyer: boolean; onboarding: boolean; start: "sends-itself" | "waits-for-ok" | "needs-address" | "by-hand"; /** Reminders go out without anyone clicking. */ reminds: boolean }): Next[] {
  const who = o.name || "The supplier";
  const approve: Next = o.buyer ? { title: "You approve them", detail: "Nobody can order from them before that" } : { title: "Procurement approves them", detail: "You get an email when they decide. Nobody can order from them before that" };
  if (!o.onboarding) return [approve];
  const first: Next = !o.email ? { title: o.buyer ? "You add their email address" : "Procurement gets their email address", detail: "Their onboarding link goes there" }
    : o.buyer ? { title: `${who} gets an onboarding link`, detail: `Sent to ${o.email}, if you choose to invite them now` }
    : o.start === "sends-itself" ? { title: `${who} is emailed an onboarding link`, detail: `Sent to ${o.email} as soon as you ask` } : { title: "Procurement sends them an onboarding link", detail: `It goes to ${o.email}` };
  return [first, { title: "They fill in their own details", detail: `Tax, bank and company details, and documents${o.reminds ? ". They're reminded if they forget" : ""}` }, approve];
}
