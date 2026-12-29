import { createHash, createHmac, timingSafeEqual } from "crypto";

// Whoever runs Veltriance signs in with PLATFORM_ADMIN_SECRET. It has nothing to do with customer accounts,
// so no customer, Admins included, can reach these controls. Changing the secret signs everyone out.

export const OPERATOR_COOKIE = "vt_operator";
export const OPERATOR_HOURS = 8;
const MIN_LENGTH = 24;

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const hash = (s: string) => createHash("sha256").update(s).digest();
const secret = () => process.env.PLATFORM_ADMIN_SECRET?.trim() ?? "";
const sign = (expires: string) => createHmac("sha256", hash(`veltriance-operator:${secret()}`)).update(expires).digest();

/** The web page is open to guessing in a way a command isn't, so it needs a properly long code. */
export const operatorPageReady = () => secret().length >= MIN_LENGTH;
export const isOperatorSecret = (given: string) => !!secret() && same(hash(given.trim()), hash(secret()));

export function operatorSession(now = Date.now()): string {
  const expires = String(now + OPERATOR_HOURS * 3_600_000);
  return `${expires}.${sign(expires).toString("base64url")}`;
}

export function isOperatorSession(token: string | undefined, now = Date.now()): boolean {
  const [expires, sig] = (token ?? "").split(".");
  if (!operatorPageReady() || !sig || !/^\d+$/.test(expires) || Number(expires) <= now) return false;
  return same(Buffer.from(sig, "base64url"), sign(expires));
}
