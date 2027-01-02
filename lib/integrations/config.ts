import type { IntegrationDef } from "@/lib/integrations-catalog";
import type { Config } from "@/lib/integrations/vault";

// Pure rules for the details somebody types in about another system.

const HOSTS: Record<string, RegExp> = { slack: /^hooks\.slack(-gov)?\.com$/, teams: /\.(logic\.azure\.(com|us)|powerplatform\.(com|us)|powerautomate\.(com|us)|webhook\.office\.com)$/ };
/** Why this can't be a channel's address, or null. */
export function webhookProblem(key: string, address: string): string | null {
  let u: URL; try { u = new URL(address.trim()); } catch { return "That isn't a full web address"; }
  return u.protocol === "https:" && HOSTS[key]?.test(u.hostname) ? null : key === "slack" ? "A Slack webhook address starts with https://hooks.slack.com/" : "That isn't an address Teams gives out. Copy it again from the workflow";
}

/** What says which company's books these are. With another one, nothing we sent before is there. */
const WHOSE: Record<string, string[]> = { netsuite: ["accountId"], quickbooks: ["realmId", "sandbox"], xero: ["clientId"], tally: ["gatewayUrl", "companyName"], coupa: ["baseUrl"] };
const differ = (keys: string[], a: Config, b: Config) => keys.some(k => (a[k] ?? "").trim() !== (b[k] ?? "").trim());
export const isElsewhere = (key: string, now: Config, before: Config) => differ(WHOSE[key] ?? ["suppliersUrl"], now, before);

/**
 * The details to use: what was typed, with saved passwords filled in where they were left empty. A saved password only goes
 * where it went before, so after a change of address or account it has to be typed again.
 */
export function settle(def: IntegrationDef, typed: Config, saved: Config | null): { config: Config } | { error: string } {
  const config: Config = {}, where = [...new Set([...def.fields.filter(f => f.type === "url").map(f => f.key), ...(WHOSE[def.key] ?? [])])];
  for (const f of def.fields) { const v = typed[f.key]?.trim(); if (v) config[f.key] = v; }
  const moved = !!saved && differ(where, config, saved);
  for (const f of def.fields) {
    if (f.type !== "password" || config[f.key] || !saved?.[f.key]) continue;
    if (!moved) config[f.key] = saved[f.key];
    else if (f.required) return { error: `Enter the ${f.label.toLowerCase()} again, because the address or account has changed.` };
  }
  const missing = def.fields.filter(f => f.required && !config[f.key]);
  if (missing.length) return { error: `Fill in ${missing.map(f => f.label).join(", ")} first.` };
  for (const f of def.fields) {
    const v = config[f.key];
    if (!v) continue;
    if (f.type === "choice" && !f.options?.some(o => o.value === v)) return { error: `Choose one of the answers for "${f.label}".` };
    if (f.type !== "url") continue;
    let u: URL; try { u = new URL(v); } catch { return { error: `${f.label} isn't a full web address. It starts with https://` }; }
    if (u.protocol !== "https:") return { error: `${f.label} has to start with https://, so nobody can read what's sent.` };
  }
  const wrong = def.via === "chat" ? webhookProblem(def.key, config.webhookUrl) : null;
  return wrong ? { error: `${wrong}.` } : { config };
}

/** What may be shown of saved details: never a password, only that there is one. */
export const shown = (def: IntegrationDef, c: Config): { values: Config; secrets: string[] } => ({
  values: Object.fromEntries(def.fields.filter(f => f.type !== "password" && c[f.key]).map(f => [f.key, c[f.key]])), secrets: def.fields.filter(f => f.type === "password" && c[f.key]).map(f => f.key),
});
