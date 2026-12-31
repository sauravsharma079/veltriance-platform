// Turns someone's own words for timing ("next Friday", "end of March", "15/03/2027", "in 2 weeks") into a date.
// Dates are midnight UTC, the same as a date picked in a form. A day without a year means the next time it comes round.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, "couple of": 2, "a couple of": 2 };
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
/** Only a day that exists: 31 February isn't quietly turned into March. */
const real = (y: number, m: number, d: number) => { const x = utc(y, m, d); return x.getUTCMonth() === m && x.getUTCDate() === d ? x : null; };
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

export function parseRequiredDate(text: string | null | undefined, now = new Date()): Date | null {
  const s = (text ?? "").toLowerCase().replace(/[,.]/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const Y = now.getUTCFullYear(), M = now.getUTCMonth(), D = now.getUTCDate(), today = utc(Y, M, D);
  const plus = (n: number) => utc(Y, M, D + n);
  /** This year, or next year if that day has already gone. */
  const coming = (m: number, d: number) => { const x = real(Y, m, d); return x && x < today ? real(Y + 1, m, d) : x ?? real(Y + 1, m, d); };
  const monthEnd = (m: number, y?: number) => { const x = utc(y ?? Y, m + 1, 0); return y === undefined && x < today ? utc(Y + 1, m + 1, 0) : x; };

  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return real(+m[1], +m[2] - 1, +m[3]);
  // Day first, as written in India and most places; only a "month" above 12 can mean the other order.
  m = s.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?\b/);
  if (m) { const [d, mo] = +m[2] > 12 ? [+m[2], +m[1]] : [+m[1], +m[2]]; return m[3] ? real(year(m[3]), mo - 1, d) : coming(mo - 1, d); }

  m = s.match(new RegExp(`\\b(\\d{1,2}) (?:of )?${MONTH}\\b(?: (\\d{4}))?`));
  if (m) { const mo = MONTHS.indexOf(m[2].slice(0, 3)); return m[3] ? real(+m[3], mo, +m[1]) : coming(mo, +m[1]); }
  m = s.match(new RegExp(`\\b${MONTH} (\\d{1,2})\\b(?: (\\d{4}))?`));
  if (m) { const mo = MONTHS.indexOf(m[1].slice(0, 3)); return m[3] ? real(+m[3], mo, +m[2]) : coming(mo, +m[2]); }

  if (/\b(asap|today|immediately|right away|urgently)\b/.test(s)) return today;
  if (/\bday after tomorrow\b/.test(s)) return plus(2);
  if (/\btomorrow\b/.test(s)) return plus(1);
  m = s.match(/\b(\d+|a couple of|couple of|an?|one|two|three|four|five|six) (day|week|month)s?\b/);
  if (m) { const n = NUMBER[m[1]] ?? Number(m[1]); return n > 1000 ? null : m[2] === "day" ? plus(n) : m[2] === "week" ? plus(7 * n) : utc(Y, M + n, Math.min(D, new Date(Date.UTC(Y, M + n + 1, 0)).getUTCDate())); }

  if (/\bnext week\b/.test(s)) return plus(7);
  if (/\b(this week|end of (the )?week)\b/.test(s)) return plus((5 - now.getUTCDay() + 7) % 7);
  if (/\bnext month\b/.test(s)) return utc(Y, M + 2, 0);
  if (/\b(this month|end of (the )?month|month end)\b/.test(s)) return utc(Y, M + 1, 0);
  if (/\b(this quarter|end of (the )?quarter|quarter end)\b/.test(s)) return utc(Y, M - (M % 3) + 3, 0);
  if (/\bnext year\b/.test(s)) return utc(Y + 1, 11, 31);
  if (/\b(this year|end of (the )?year|year end)\b/.test(s)) return utc(Y, 11, 31);

  m = s.match(/\b(next )?(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/);
  if (m) { const ahead = (DAYS.indexOf(m[2].slice(0, 3)) - now.getUTCDay() + 7) % 7 || 7; return plus(ahead); }
  m = s.match(new RegExp(`\\b${MONTH}\\b(?: (\\d{4}))?`));
  if (m) return monthEnd(MONTHS.indexOf(m[1].slice(0, 3)), m[2] ? +m[2] : undefined);
  return null;
}

/** For a delivery date: a day already gone is a mistake, not a wish. */
export function isPast(d: Date, now = new Date()): boolean {
  return d.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 86_400_000; // a day's grace for time zones
}

// ─── When a service runs ─────────────────────────────────────────────────────

export type Span = { n: number; unit: "day" | "week" | "month" | "year" };
const SPAN = /(\bin\s+)?\b(\d+|a couple of|couple of|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ -](day|week|month|year)s?\b/g;

/** The last day of something that starts on a day and runs for a while: six months from 1 February ends on 31 July. */
export function lastDay(start: Date, { n, unit }: Span): Date {
  const Y = start.getUTCFullYear(), M = start.getUTCMonth(), D = start.getUTCDate();
  if (unit === "day" || unit === "week") return utc(Y, M, D + n * (unit === "week" ? 7 : 1) - 1);
  const months = n * (unit === "year" ? 12 : 1), days = utc(Y, M + months + 1, 0).getUTCDate();
  return D > days ? utc(Y, M + months, days) : utc(Y, M + months, D - 1);
}

/** Like a date something is needed by, except that "March" and "next month" mean the start of it. */
function startIn(text: string, now: Date): Date | null {
  const Y = now.getUTCFullYear(), M = now.getUTCMonth(), today = utc(Y, M, now.getUTCDate());
  if (/\b(end|close) of\b/.test(text)) return parseRequiredDate(text, now);
  if (/\bnext month\b/.test(text)) return utc(Y, M + 1, 1);
  if (/\bnext year\b/.test(text)) return utc(Y + 1, 0, 1);
  if (/\bnext week\b/.test(text)) return utc(Y, M, today.getUTCDate() + ((8 - today.getUTCDay()) % 7 || 7));
  if (/\bnow|straight ?away|as soon as\b/.test(text)) return today;
  const m = text.replace(/\b(may) (be|we|i|it)\b/g, "").match(new RegExp(`^\\D*?\\b${MONTH}\\b(?: (\\d{4}))?\\D*$`));
  if (m) { const mo = MONTHS.indexOf(m[1].slice(0, 3)); return m[2] ? utc(+m[2], mo, 1) : mo === M ? today : utc(mo < M ? Y + 1 : Y, mo, 1); }
  return parseRequiredDate(text, now);
}

/** "1 February to 31 July", "March for six months", "6 months". Whatever isn't said is null. */
export function parsePeriod(text: string | null | undefined, now = new Date()): { start: Date | null; end: Date | null; span: Span | null } {
  let s = (text ?? "").toLowerCase().replace(/[,.]/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ").trim(), span: Span | null = null;
  // "In two weeks" is when it starts. "Two weeks" is how long it lasts.
  for (const m of s.matchAll(SPAN)) if (!m[1]) { const n = NUMBER[m[2]] ?? Number(m[2]); if (n > 0 && n <= 1000) { span = { n, unit: m[3] as Span["unit"] }; s = s.replace(m[0], " ").replace(/\bfor\s*$/, "").trim(); } break; }
  const [from, ...rest] = s.split(/\s+(?:to|until|till|through|up to|ending|and ends?|-|–)\s+|^(?:to|until|till|up to|ending)\s+|\s*–\s*/), to = rest.join(" ").trim();
  let end = to ? parseRequiredDate(to, now) : null, start = from.trim() ? startIn(from.trim(), now) : null;
  // "1 to 15 March"
  const bare = from.match(/^\D*(\d{1,2})\D*$/);
  if (!start && bare && end) start = real(end.getUTCFullYear(), end.getUTCMonth(), +bare[1]);
  if (start && end && end < start && !/\d{4}/.test(to)) end = utc(end.getUTCFullYear() + 1, end.getUTCMonth(), end.getUTCDate());
  if (start && !end && span) end = lastDay(start, span);
  return { start, end, span };
}
