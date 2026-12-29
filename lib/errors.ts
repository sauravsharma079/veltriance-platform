import type { ZodError } from "zod";

// Turns whatever went wrong into words for the person who hit it. Messages we wrote ourselves ("This contract is closed")
// pass through; anything from the database, the network or the language itself is replaced, because it only confuses
// people and can give away how the system is built. The original belongs in the server log: use errorDetail there.

export const SORRY = "Something went wrong on our side. Please try again";
const OFFLINE = "Couldn't reach the server. Check your connection and try again";

const BY_CODE: Record<string, string> = {
  P2002: "That's already in use. Choose something different",
  P2003: "Something else still depends on this, so it can't be changed",
  P2025: "That no longer exists. Reload the page and try again",
  P1001: "The system is busy right now. Please try again in a minute", P1002: "The system is busy right now. Please try again in a minute",
  P2024: "The system is busy right now. Please try again in a minute", P2028: "The system is busy right now. Please try again in a minute",
  // The sign-in service
  invalid_credentials: "That email and password don't match", email_not_confirmed: "Confirm your email first, using the link we sent you",
  user_already_exists: "There's already an account with that email. Sign in instead", email_exists: "There's already an account with that email. Sign in instead",
  weak_password: "Choose a stronger password", same_password: "Choose a password you haven't used here before",
  over_request_rate_limit: "Too many tries. Wait a few minutes and try again", over_email_send_rate_limit: "Too many tries. Wait a few minutes and try again",
  email_address_invalid: "That email address isn't valid", signup_disabled: "New accounts can't be created here. Ask your Admin for an invitation",
};
const TECHNICAL_NAME = /^(Prisma|TypeError|SyntaxError|ReferenceError|RangeError|ZodError|\$ZodError|AggregateError|AbortError|TimeoutError|Auth\w*Error|Storage\w*Error)/;
// Several lines, code words, or NAMES_LIKE_THIS: nobody writes those for a reader.
const TECHNICAL_TEXT = /[\r\n]|\bprisma\b|invocation|fetch failed|unexpected (token|end)|is not (a function|defined|valid JSON|iterable)|cannot read|unique constraint|foreign key|database error|^(Groq|Gemini|Anthropic) \d{3}|<\/?[a-z]+[ >]/i;
const CODE_NAME = /\b[A-Z]{2,}_[A-Z_]{2,}\b|\bE(CONN|NOT|TIMED|AI_)[A-Z]*/;

/** What to tell the person. `fallback` says what failed when we have nothing better: "Couldn't save the contract". */
export function errorMessage(e: unknown, fallback = SORRY): string {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const { code, name } = (e && typeof e === "object" ? e : {}) as { code?: unknown; name?: unknown };
  if (typeof code === "string" && BY_CODE[code]) return BY_CODE[code];
  if (/^(Failed to fetch|Load failed|NetworkError)/.test(text)) return OFFLINE;
  if (!text.trim() || (typeof code === "string" && /^(P\d{4}|E[A-Z]{3,})$/.test(code)) || (typeof name === "string" && TECHNICAL_NAME.test(name))) return fallback;
  return TECHNICAL_TEXT.test(text) || CODE_NAME.test(text) ? fallback : text;
}

/** The whole story, for the server log only. */
export const errorDetail = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message.replace(/\s+/g, " ").trim()}${e.cause instanceof Error ? ` (${e.cause.message})` : ""}` : String(e));

const label = (path: PropertyKey[]) => {
  const key = [...path].reverse().find((p): p is string => typeof p === "string");
  return key ? key.replace(/Id$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase() : "form";
};

/** The first thing wrong with a submitted form. Keeps a message the form's author wrote, and rewrites the library's own. */
export function problem(error: Pick<ZodError, "issues">): string {
  const i = error.issues[0] as { code?: string; message: string; path: PropertyKey[]; minimum?: number | bigint; origin?: string } | undefined;
  if (!i) return "Check the form and try again";
  if (!/^(Invalid|Too (small|big)|Unrecognized|Expected|Required)/.test(i.message)) return i.message;
  const what = `the ${label(i.path)}`;
  if (i.code === "invalid_type" && /undefined|null|NaN/.test(i.message)) return `Fill in ${what}`;
  if (i.code === "too_small") return i.origin === "string" ? (Number(i.minimum) <= 1 ? `Fill in ${what}` : `Use at least ${i.minimum} characters for ${what}`) : i.origin === "array" ? `Add at least ${i.minimum} to ${what}` : `Check ${what}. It's too low`;
  if (i.code === "too_big") return `Check ${what}. It's too ${i.origin === "string" ? "long" : i.origin === "array" ? "many" : "high"}`;
  return `Check ${what}`;
}
