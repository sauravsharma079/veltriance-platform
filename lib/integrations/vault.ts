import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";

// Passwords and keys for other systems are sealed before they're saved, so a copy of the database is no use for signing in
// to them. The key comes from the server's own settings and is never stored next to them.

export type Config = Record<string, string>;
const PREFIX = "v1.";
/** The first one seals. The second still opens what was sealed before CREDENTIALS_KEY was set. */
const keys = () => {
  const from = [process.env.CREDENTIALS_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY].filter((x): x is string => !!x);
  if (!from.length) throw new Error("Nothing to seal connection details with: set CREDENTIALS_KEY");
  return from.map(f => Buffer.from(hkdfSync("sha256", f, "ocriwa", "connection-details", 32)));
};

export function seal(config: Config): Prisma.InputJsonObject {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", keys()[0], iv), body = Buffer.concat([c.update(JSON.stringify(config), "utf8"), c.final()]);
  return { sealed: PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url") };
}
/** What was saved. Details from before they were sealed are read as they are. Null when they can't be opened any more. */
export function unseal(saved: unknown): Config | null {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const sealed = (saved as { sealed?: unknown }).sealed;
  if (typeof sealed !== "string") return Object.fromEntries(Object.entries(saved).filter((e): e is [string, string] => typeof e[1] === "string"));
  const all = Buffer.from(sealed.slice(PREFIX.length), "base64url");
  for (const key of keys()) {
    try {
      const d = createDecipheriv("aes-256-gcm", key, all.subarray(0, 12));
      d.setAuthTag(all.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(all.subarray(28)), d.final()]).toString("utf8")) as Config;
    } catch { /* sealed with the other one, or not readable any more */ }
  }
  return null;
}
