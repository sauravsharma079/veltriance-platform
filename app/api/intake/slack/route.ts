import { NextRequest, NextResponse, after } from "next/server";
import { verifySlack } from "@/lib/inbound-verify";
import { handleIntakeMessage } from "@/lib/intake-agent";
import { rateLimit } from "@/lib/rate-limit";
import { errorDetail } from "@/lib/errors";

/**
 * Slack slash command, e.g. `/buy 10 laptops, about 60000 each, for design`. Create a Slack app with a slash command
 * pointing here and set SLACK_SIGNING_SECRET and SLACK_BOT_TOKEN (needs users:read and users:read.email).
 * Slack proves who sent it, and the person is matched to their account by Slack email.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.SLACK_SIGNING_SECRET, bot = process.env.SLACK_BOT_TOKEN;
  if (!secret || !bot) return NextResponse.json({ error: "Slack intake isn't configured" }, { status: 503 });
  const raw = await req.text();
  if (!verifySlack({ secret, timestamp: req.headers.get("x-slack-request-timestamp"), signature: req.headers.get("x-slack-signature"), body: raw }))
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  const f = new URLSearchParams(raw);
  const slackUser = f.get("user_id") ?? "", text = (f.get("text") ?? "").trim(), responseUrl = f.get("response_url") ?? "";
  if (!rateLimit(`intake-slack:${slackUser}`, 10, 3_600_000).ok) return NextResponse.json({ response_type: "ephemeral", text: "You're sending requests too quickly — try again in a little while." });
  if (!text) return NextResponse.json({ response_type: "ephemeral", text: "Tell me what you need, e.g. `/buy 10 laptops, about 60000 each, for the design team`." });

  const origin = req.nextUrl.origin;
  after(async () => {
    const say = (t: string) => responseUrl.startsWith("https://hooks.slack.com/") ? fetch(responseUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ response_type: "ephemeral", text: t }) }).catch(() => {}) : Promise.resolve();
    try {
      const info = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(slackUser)}`, { headers: { Authorization: `Bearer ${bot}` } }).then(r => r.json()) as { ok?: boolean; user?: { profile?: { email?: string } } };
      const email = info.user?.profile?.email;
      if (!email) return say("I couldn't tell who you are from your Slack profile. Ask your admin to check the app's permissions.");
      const reply = await handleIntakeMessage({ channel: "slack", senderEmail: email, text, origin });
      await say(reply?.text ?? "I couldn't find a Veltriance account for your Slack email address. Ask your admin to invite you.");
    } catch (e) { console.error("[intake slack]", errorDetail(e)); await say("Something went wrong — please try again."); }
  });
  return NextResponse.json({ response_type: "ephemeral", text: "On it — reading your request…" });
}
