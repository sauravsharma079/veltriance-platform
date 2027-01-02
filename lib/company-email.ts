// Which email addresses can open a workspace: a company's own, never a personal mailbox or a throwaway one. Pure.

/** Services anyone can get an address from, whichever country's version they use ("yahoo.co.in", "hotmail.fr"). */
const FREE_EVERYWHERE = /^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|aol|gmx|yandex|zoho|proton|protonmail|icloud)\.(com|net|org|me|[a-z]{2}|com?\.[a-z]{2})$/;
const FREE = new Set(["me.com", "mac.com", "pm.me", "mail.com", "email.com", "usa.com", "mail.ru", "bk.ru", "inbox.ru", "list.ru", "ya.ru", "rambler.ru", "web.de", "t-online.de", "freenet.de", "gmx.at", "gmx.ch", "orange.fr", "wanadoo.fr", "free.fr", "laposte.net", "sfr.fr", "libero.it", "virgilio.it", "tiscali.it", "terra.com.br", "uol.com.br", "bol.com.br", "qq.com", "163.com", "126.com", "sina.com", "sohu.com", "foxmail.com", "yeah.net", "naver.com", "hanmail.net", "daum.net", "rediffmail.com", "rediff.com", "sify.com", "btinternet.com", "sky.com", "talktalk.net", "virginmedia.com", "ntlworld.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "bellsouth.net", "cox.net", "charter.net", "earthlink.net", "juno.com", "optonline.net", "shaw.ca", "rogers.com", "sympatico.ca", "bigpond.com", "bigpond.net.au", "optusnet.com.au", "xtra.co.nz", "zohomail.com", "zohomail.in", "fastmail.com", "fastmail.fm", "hushmail.com", "tutanota.com", "tutanota.de", "tuta.io", "tuta.com", "hey.com", "duck.com", "inbox.com", "mail.ee", "seznam.cz", "wp.pl", "o2.pl", "onet.pl", "interia.pl", "abv.bg", "ukr.net"]);
const THROWAWAY = new Set(["mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net", "temp-mail.org", "temp-mail.io", "tempmail.com", "tempmail.net", "tempmailo.com", "tempr.email", "throwawaymail.com", "trashmail.com", "trashmail.de", "yopmail.com", "yopmail.fr", "yopmail.net", "getnada.com", "nada.email", "dispostable.com", "maildrop.cc", "mailnesia.com", "mintemail.com", "moakt.com", "mohmal.com", "fakeinbox.com", "emailondeck.com", "spamgourmet.com", "mytemp.email", "burnermail.io", "mail.tm", "inboxkitten.com", "discard.email", "getairmail.com", "minuteinbox.com", "tempinbox.com", "tmpmail.org", "1secmail.com", "33mail.com", "anonaddy.com", "simplelogin.com"]);

export function companyDomain(email: string): { ok: true; domain: string } | { ok: false; error: string } {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) return { ok: false, error: "Enter your full work email address" };
  if (FREE_EVERYWHERE.test(domain) || FREE.has(domain)) return { ok: false, error: `Use your work email. ${domain} is a personal mailbox, so it can't show which company you're from` };
  const throwaway = [...THROWAWAY].some(d => domain === d || domain.endsWith(`.${d}`));
  return throwaway ? { ok: false, error: "Use your work email. That address is a temporary one" } : { ok: true, domain };
}

/** "acme" from "acme.com", "mail.acme.co.uk" or "eu.acme.com". It becomes the workspace's short name. */
export function nameFromDomain(domain: string): string {
  const parts = domain.split(".").slice(0, -1);
  if (parts.length > 1 && /^(com?|org|net|ac|gov|edu|ltd|plc|nhs|gob|govt)$/.test(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1].slice(0, 26);
}

/** The company a workspace belongs to, going by its people: the domain most of them share, or the earliest person's when it's a tie.
 *  Personal mailboxes don't count, and a few guests from elsewhere don't make it theirs. Give the emails oldest first. */
export function homeDomain(emails: string[]): string | null {
  const count = new Map<string, number>();
  for (const e of emails) { const c = companyDomain(e); if (c.ok) count.set(c.domain, (count.get(c.domain) ?? 0) + 1); }
  let best: string | null = null;
  for (const [domain, n] of count) if (best === null || n > count.get(best)!) best = domain;
  return best;
}
