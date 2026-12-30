import { createHmac, timingSafeEqual } from "crypto";

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const TOLERANCE_SEC = 300;

/** Svix-style webhook signature (used by Resend). `secret` is the "whsec_…" value from the dashboard. */
export function verifySvix(opts: { secret: string; id: string | null; timestamp: string | null; signature: string | null; body: string; nowSec?: number }): boolean {
  const { secret, id, timestamp, signature, body } = opts;
  if (!id || !timestamp || !signature) return false;
  const ts = Number(timestamp), now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > TOLERANCE_SEC) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some(part => {
    const [v, sig] = part.split(",");
    if (v !== "v1" || !sig) return false;
    try { return same(Buffer.from(sig, "base64"), expected); } catch { return false; }
  });
}

/** Slack request signature: v0=hex(HMAC-SHA256(signing secret, "v0:timestamp:body")). */
export function verifySlack(opts: { secret: string; timestamp: string | null; signature: string | null; body: string; nowSec?: number }): boolean {
  const { secret, timestamp, signature, body } = opts;
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp), now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > TOLERANCE_SEC) return false;
  const expected = Buffer.from(`v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`);
  return same(Buffer.from(signature), expected);
}

/** "Priya S <priya@x.com>" → "priya@x.com" */
export function parseSender(from: unknown): string | null {
  const s = typeof from === "string" ? from : Array.isArray(from) ? String(from[0] ?? "") : "";
  const m = s.match(/<([^>]+)>/)?.[1] ?? s;
  const e = m.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** Drops quoted replies and signatures so the model reads only what the person just wrote. */
export function stripQuoted(text: string): string {
  const cut = text.split(/\r?\n/).findIndex(l => /^(>|On .+ wrote:|From:\s.*@|\[You wrote\]|-{2,}\s*(Original Message|Forwarded)|_{5,}|--\s*$|Sent from my )/i.test(l.trim()));
  return (cut === -1 ? text : text.split(/\r?\n/).slice(0, cut).join("\n")).trim();
}

export const isAutoReply = (subject: string, sender: string) => /^(auto(matic)? ?reply|auto:|out of office|undeliverable|delivery status)/i.test(subject.trim()) || /(no-?reply|mailer-daemon|postmaster)@/i.test(sender);

/** When we ask for a missing detail we repeat what they told us, between these marks. Their mail program quotes it back in the reply, so the two can be put together again. */
export const carry = (text: string) => `[You wrote]\n${text}\n[End]`;
export function carried(raw: string): string | null {
  const m = raw.replace(/^[ \t]*(>[ \t]?)+/gm, "").match(/\[You wrote\]([\s\S]*?)\[End\]/);
  return m?.[1].trim().slice(0, 6000) || null;
}
