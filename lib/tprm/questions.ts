import type { Level, Profile } from "@/lib/tprm/exposure";

// What suppliers are asked. Written so someone running a small company can answer without looking anything up.
// `gap` is what a bad answer means, worded as the problem to fix. `weight` 3 is something we wouldn't do without.

export type Area = "Sanctions & compliance" | "Anti-bribery & corruption" | "Financial" | "Operational & business continuity" | "Information security & cyber" | "Data privacy" | "ESG & human rights" | "Legal & regulatory" | "Concentration & fourth-party";
export type Question = { id: string; area: Area; text: string; help?: string; gap: string; weight: 1 | 2 | 3; /** "NO" when no is the good answer. */ good?: "NO"; /** Only asked when they could do real harm. */ deep?: true };

const q = (area: Area, rows: Omit<Question, "area">[]): Question[] => rows.map(r => ({ area, ...r }));
// An id is stored with every answer, so never reuse or rename one.
export const QUESTIONS: Question[] = [
  ...q("Information security & cyber", [
    { id: "sec-mfa", text: "Do your people need a second step, such as a code on their phone, to sign in to systems that hold our information?", gap: "No second step at sign-in on systems that hold our information", weight: 3 },
    { id: "sec-encrypt", text: "Is our information encrypted, both where it's stored and when it's sent?", gap: "Our information isn't encrypted everywhere it's stored and sent", weight: 3 },
    { id: "sec-access", text: "Is access given only to those who need it, and removed the day someone leaves?", gap: "Access isn't limited to those who need it, or isn't removed when people leave", weight: 2 },
    { id: "sec-patch", text: "Are security updates installed within 30 days of release?", gap: "Security updates take longer than 30 days to install", weight: 2 },
    { id: "sec-incident", text: "Would you tell us about a security incident affecting us within 72 hours?", gap: "No commitment to tell us about a security incident within 72 hours", weight: 3 },
    { id: "sec-breach", text: "Have you had a security incident in the last three years that exposed a customer's information?", help: "Tell us in the note what happened and what changed since.", gap: "Had a security incident that exposed customer information in the last three years", weight: 2, good: "NO" },
    { id: "sec-owner", text: "Is one named person responsible for information security?", gap: "Nobody is responsible for information security", weight: 1, deep: true },
    { id: "sec-test", text: "Has an outside company tested your security in the last 12 months?", gap: "No outside security test in the last 12 months", weight: 2, deep: true },
    { id: "sec-cert", text: "Do you hold a current independent certificate, such as ISO 27001 or a SOC 2 report?", help: "You can add it under Documents below.", gap: "No independent security certificate", weight: 1, deep: true },
    { id: "sec-train", text: "Does everyone get security training at least once a year?", gap: "Staff don't get yearly security training", weight: 1, deep: true },
    { id: "sec-log", text: "Do you keep records of who opened our information, and check them?", gap: "No record is kept or checked of who opened our information", weight: 2, deep: true },
  ]),
  ...q("Data privacy", [
    { id: "prv-purpose", text: "Do you use personal details you get from us only for the work we've agreed?", gap: "Personal details may be used beyond the agreed work", weight: 3 },
    { id: "prv-agreement", text: "Will you sign a data protection agreement with us?", gap: "Won't sign a data protection agreement", weight: 3 },
    { id: "prv-delete", text: "Do you delete or return personal details when the work ends?", gap: "Personal details aren't deleted or returned when the work ends", weight: 2 },
    { id: "prv-where", text: "Can you tell us every country where our personal details are stored?", help: "List the countries in the note.", gap: "Can't say which countries our personal details are stored in", weight: 2 },
    { id: "prv-rights", text: "Can you find, correct or delete one person's details within 30 days if we ask?", gap: "Can't find, correct or delete one person's details within 30 days", weight: 2, deep: true },
    { id: "prv-regulator", text: "Has a data protection authority investigated you in the last three years?", gap: "Was investigated by a data protection authority in the last three years", weight: 2, good: "NO", deep: true },
  ]),
  ...q("Operational & business continuity", [
    { id: "ops-plan", text: "Do you have a written plan for keeping our work going if something goes badly wrong?", gap: "No written plan for keeping our work going after a disruption", weight: 3 },
    { id: "ops-insurance", text: "Do you hold current liability insurance?", help: "You can add the certificate under Documents below.", gap: "No current liability insurance", weight: 2 },
    { id: "ops-backup", text: "Is our information backed up, and have you tried restoring it in the last 12 months?", gap: "Backups are missing, or haven't been tested in the last 12 months", weight: 2, deep: true },
    { id: "ops-tested", text: "Have you practised that plan in the last 12 months?", gap: "The continuity plan hasn't been practised in the last 12 months", weight: 2, deep: true },
    { id: "ops-key", text: "Could the work carry on if the one or two people who know it best weren't there?", gap: "The work depends on one or two people", weight: 1, deep: true },
  ]),
  ...q("Anti-bribery & corruption", [
    { id: "abc-policy", text: "Do you have a written rule against giving or taking bribes, and do your people know it?", gap: "No written rule against bribery that staff know about", weight: 3 },
    { id: "abc-case", text: "Has your company, or anyone running it, been investigated for bribery or fraud in the last five years?", gap: "Investigated for bribery or fraud in the last five years", weight: 3, good: "NO" },
    { id: "abc-conflict", text: "Does anyone at your company have a close personal or family link with someone who works for us?", help: "That isn't a problem in itself. Say who in the note.", gap: "Has a personal link with someone who works for us, which needs managing", weight: 1, good: "NO" },
    { id: "abc-report", text: "Can your people report wrongdoing without giving their name?", gap: "Staff can't report wrongdoing anonymously", weight: 1, deep: true },
  ]),
  ...q("Sanctions & compliance", [
    { id: "san-owner", text: "Will you tell us who owns 25% or more of your company?", help: "List them in the note.", gap: "Won't say who owns the company", weight: 2 },
    { id: "san-list", text: "Is your company, an owner or a director on any government's sanctions list?", gap: "Says the company, an owner or a director is on a sanctions list", weight: 3, good: "NO" },
    { id: "san-trade", text: "Do you do business in countries under broad sanctions?", help: "Say which in the note.", gap: "Does business in countries under broad sanctions", weight: 2, good: "NO", deep: true },
  ]),
  ...q("Financial", [
    { id: "fin-solvent", text: "Can you pay your debts as they fall due?", gap: "Says it can't pay its debts as they fall due", weight: 3 },
    { id: "fin-accounts", text: "Were your latest yearly accounts filed on time?", gap: "The latest yearly accounts weren't filed on time", weight: 1 },
    { id: "fin-depend", text: "Does one customer bring in more than half of your income?", gap: "More than half of their income comes from one customer", weight: 1, good: "NO", deep: true },
  ]),
  ...q("Legal & regulatory", [
    { id: "leg-dispute", text: "Are you in a legal dispute that could stop you doing this work?", gap: "In a legal dispute that could stop the work", weight: 2, good: "NO" },
    { id: "leg-licence", text: "Do you hold every licence and permit this work needs?", gap: "Doesn't hold every licence or permit the work needs", weight: 3 },
  ]),
  ...q("ESG & human rights", [
    { id: "esg-labour", text: "Can you confirm nobody working for you, or for your suppliers, is under age or forced to work?", gap: "Can't confirm that nobody in its supply chain is under age or forced to work", weight: 3 },
    { id: "esg-pay", text: "Is everyone paid at least the legal minimum, on time?", gap: "Not everyone is paid the legal minimum on time", weight: 2 },
    { id: "esg-safety", text: "Has anyone died or been seriously hurt working for you in the last three years?", gap: "Someone died or was seriously hurt at work in the last three years", weight: 2, good: "NO" },
    { id: "esg-env", text: "Do you measure your effect on the environment, such as carbon and waste?", gap: "Doesn't measure its effect on the environment", weight: 1, deep: true },
  ]),
  ...q("Concentration & fourth-party", [
    { id: "sub-list", text: "Will you give us a list of the companies you pass our work to, and tell us before it changes?", help: "List them in the note.", gap: "Won't say which companies our work is passed to", weight: 2 },
    { id: "sub-rules", text: "Do those companies have to follow the same rules you've agreed with us?", gap: "Subcontractors don't have to follow the rules agreed with us", weight: 3 },
    { id: "sub-check", text: "Do you check those companies before using them, and every year after?", gap: "Subcontractors aren't checked before use and yearly", weight: 1, deep: true },
  ]),
];
export const QUESTION = new Map(QUESTIONS.map(x => [x.id, x]));

/** What we look up ourselves, because a supplier wouldn't tell us. */
export const CHECKS = [
  { id: "sanctions", area: "Sanctions & compliance", label: "Sanctions lists", help: "Search the company, its owners and directors on the official lists.", clear: "Nothing found on the sanctions lists", concern: "A possible sanctions match needs looking into", score: 75 },
  { id: "news", area: "Reputational", label: "News and court records", help: "Search their name with words like fraud, fine, breach and lawsuit.", clear: "Nothing worrying in the news or court records", concern: "Something worrying in the news or court records", score: 65 },
  { id: "finances", area: "Financial", label: "Financial health", help: "Look at their filed accounts or a credit report.", clear: "Their finances look sound", concern: "Their finances look weak", score: 65 },
] as const;
export type CheckId = (typeof CHECKS)[number]["id"];

/** Why an area isn't asked about, or null if it is. Pure. */
export function notRelevant(area: string, p: Profile): string | null {
  if (area === "Information security & cyber") return p.data === "none" && p.access !== "systems" ? "They hold none of our information and can't get into our systems" : null;
  if (area === "Data privacy") return p.data === "personal" || p.data === "sensitive" ? null : "They handle no personal details";
  if (area === "Concentration & fourth-party") return p.others === "no" ? "They don't pass our work to anyone" : null;
  return null;
}
const DEEP: Level[] = ["HIGH", "CRITICAL"];
/** The questions that fit this supplier. */
export const questionsFor = (p: Profile, exposure: Level) => QUESTIONS.filter(x => !notRelevant(x.area, p) && (!x.deep || DEEP.includes(exposure)));
