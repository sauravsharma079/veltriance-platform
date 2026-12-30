import { NextRequest, NextResponse, after } from "next/server";
import { verifySvix, parseSender, stripQuoted, carried, isAutoReply } from "@/lib/inbound-verify";
import { handleIntakeMessage } from "@/lib/intake-agent";
import { sendEmail } from "@/lib/email";
import { rateLimit } from "@/lib/rate-limit";
import { errorDetail } from "@/lib/errors";

/**
 * Inbound email → purchase request. Point Resend's "email.received" webhook here (Resend inbound must be set up
 * on a receiving address such as requests@yourdomain) and set RESEND_WEBHOOK_SECRET to its signing secret.
 * Only replies to people who have an account, and never to automatic mail, so it can't be used to spam or probe.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Email intake isn't configured" }, { status: 503 });
  const raw = await req.text();
  if (!verifySvix({ secret, id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature"), body: raw }))
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let evt: { type?: string; data?: { email_id?: string; from?: unknown; subject?: string; text?: string } };
  try { evt = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (evt.type !== "email.received" || !evt.data) return NextResponse.json({ ok: true, ignored: true });
  const { email_id, subject = "" } = evt.data;
  const sender = parseSender(evt.data.from);
  if (!sender || isAutoReply(subject, sender)) return NextResponse.json({ ok: true, ignored: true });
  if (!rateLimit(`intake-email:${sender}`, 10, 3_600_000).ok) return NextResponse.json({ ok: true, ignored: true });

  const origin = req.nextUrl.origin;
  // Answer the webhook now and do the (slow) reading afterwards, so the sender's mail provider never times out and retries.
  after(async () => {
    try {
      let text = evt.data?.text ?? "";
      if (!text && email_id && process.env.RESEND_API_KEY) {
        const r = await fetch(`https://api.resend.com/emails/receiving/${email_id}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
        if (r.ok) { const j = await r.json() as { text?: string; html?: string }; text = j.text || (j.html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "); }
      }
      const reply = await handleIntakeMessage({ channel: "email", senderEmail: sender, subject: subject.replace(/^(re|fwd?):\s*/gi, ""), text: stripQuoted(text), earlier: carried(text), origin });
      if (reply) await sendEmail({ to: sender, subject: `Your purchase request${reply.requisitionNumber ? ` ${reply.requisitionNumber}` : ""}`, text: reply.text });
    } catch (e) { console.error("[intake email]", errorDetail(e)); }
  });
  return NextResponse.json({ ok: true });
}
