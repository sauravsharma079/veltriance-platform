// How much harm a supplier could do us, from what they do for us. No database, so the form can show it as it's filled in.
// It says nothing about how careful they are: that's the risk rating.

export type Level = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const LEVELS: Level[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const levelOf = (score: number): Level => (score >= 75 ? "CRITICAL" : score >= 50 ? "HIGH" : score >= 25 ? "MEDIUM" : "LOW");

type Choice = { value: string; label: string; weight: number; /** Said back when it counts. */ says?: string };
export const FACTORS = [
  { key: "data", label: "What information of ours do they hold or see?", choices: [
    { value: "none", label: "None", weight: 0 }, { value: "business", label: "Ordinary business contacts only", weight: 15 },
    { value: "personal", label: "Personal details of our people or customers", weight: 62, says: "They handle personal details" }, { value: "sensitive", label: "Sensitive: health, financial, identity or trade secrets", weight: 92, says: "They handle sensitive information" } ] },
  { key: "access", label: "What can they get into?", choices: [
    { value: "none", label: "Nothing of ours", weight: 0 }, { value: "site", label: "Our buildings", weight: 30, says: "They come into our buildings" }, { value: "systems", label: "Our systems or network", weight: 80, says: "They can get into our systems" } ] },
  { key: "impact", label: "If they stopped tomorrow, when would it hurt?", choices: [
    { value: "little", label: "Hardly at all", weight: 5 }, { value: "weeks", label: "Within weeks", weight: 35 },
    { value: "days", label: "Within days", weight: 68, says: "We'd feel it within days if they stopped" }, { value: "hours", label: "Within hours", weight: 96, says: "We'd feel it within hours if they stopped" } ] },
  { key: "replace", label: "How hard are they to replace?", choices: [
    { value: "easy", label: "Easy, others do the same", weight: 5 }, { value: "months", label: "It would take months", weight: 50, says: "Replacing them would take months" }, { value: "none", label: "There's nobody else", weight: 88, says: "There's nobody to replace them with" } ] },
  { key: "customers", label: "Do they deal with our customers, or act in our name?", choices: [
    { value: "no", label: "No", weight: 0 }, { value: "yes", label: "Yes", weight: 50, says: "They deal with our customers or act in our name" } ] },
  { key: "others", label: "Do they pass our work to other companies?", choices: [
    { value: "no", label: "No", weight: 0 }, { value: "unknown", label: "We don't know", weight: 25, says: "We don't know if they pass our work on" }, { value: "yes", label: "Yes", weight: 40, says: "They pass our work to other companies" } ] },
] as const satisfies readonly { key: string; label: string; choices: readonly Choice[] }[];
export type FactorKey = (typeof FACTORS)[number]["key"];
export type Profile = Record<FactorKey, string> & { does?: string };

const picked = (p: Partial<Profile>) => FACTORS.flatMap(f => { const c = (f.choices as readonly Choice[]).find(x => x.value === p[f.key]); return c ? [{ key: f.key, ...c }] : []; });
export const complete = (p: Partial<Profile>): p is Profile => picked(p).length === FACTORS.length;

/** One serious factor is enough to make a supplier matter, so the worst counts most and the rest add to it. */
export function exposureOf(p: Partial<Profile>): { score: number; level: Level; because: string[] } {
  const all = picked(p);
  if (!all.length) return { score: 0, level: "LOW", because: [] };
  const worst = Math.max(...all.map(c => c.weight)), score = Math.min(100, Math.round(worst * 0.65 + (all.reduce((n, c) => n + c.weight, 0) / FACTORS.length) * 0.45));
  return { score, level: levelOf(score), because: [...all].sort((a, b) => b.weight - a.weight).flatMap(c => (c.says ? [c.says] : [])) };
}

/** Months until someone should look again. The more harm they could do, the sooner. */
export const reviewMonths = (level: Level, conditions: boolean) => Math.min({ LOW: 36, MEDIUM: 24, HIGH: 12, CRITICAL: 6 }[level], conditions ? 6 : 99);
export const EXPOSURE_WORDS: Record<string, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", CRITICAL: "Critical" };
