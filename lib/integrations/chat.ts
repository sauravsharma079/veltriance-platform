import { after } from "next/server";
import { publicBaseUrl } from "@/lib/contracts";
import { errorDetail } from "@/lib/errors";
import { sendOutbound } from "@/lib/erp/outbound";
import { CHAT_KEYS } from "@/lib/integrations-catalog";
import { webhookProblem } from "@/lib/integrations/config";
import { ConnectorError, type Send } from "@/lib/integrations/connectors";
import { plainly } from "@/lib/integrations/deliver";
import { unseal, type Config } from "@/lib/integrations/vault";
import { prisma } from "@/lib/prisma";

// Short news in a Slack or Teams channel, each with a button to the record. Everyone in the channel can read it, so it says
// what happened and what it's about, and leaves reasons, bank details and risk for Ocriwa itself.

export type News = { title: string; text: string; /** Where it leads, such as /requisitions/123. */ path: string; button: string };
/** Slack reads these three as the start of a mention or a link. */
const plain = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Pure: the message in the channel's own format. */
export function chatBody(key: string, n: News, link: string): object {
  if (key === "slack") return { text: plain(`${n.title}. ${n.text}`), blocks: [{ type: "section", text: { type: "mrkdwn", text: `*${plain(n.title)}*\n${plain(n.text)}` } }, { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: n.button }, url: link }] }] };
  // Cards there read markdown, so what people typed can't turn into a link or a heading.
  const quiet = (s: string) => s.replace(/([\\`*_[\]#])/g, "\\$1");
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text: quiet(n.title), weight: "Bolder", size: "Medium", wrap: true }, { type: "TextBlock", text: quiet(n.text), wrap: true }], actions: [{ type: "Action.OpenUrl", title: n.button, url: link }] } }] };
}
export async function say(key: string, c: Config, n: News, link: string, send: Send = sendOutbound): Promise<void> {
  const name = key === "slack" ? "Slack" : "Teams", wrong = webhookProblem(key, c.webhookUrl ?? "");
  if (wrong) throw new ConnectorError(`${wrong}.`);
  const a = await send(c.webhookUrl.trim(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chatBody(key, n, link)), timeoutMs: 10000 });
  if (a.status === 404 || a.status === 410 || a.status === 403 || a.status === 401) throw new ConnectorError(`${name} doesn't accept messages at that address any more (${a.status}). Make a new one and replace it.`);
  if (a.status < 200 || a.status >= 300) throw new ConnectorError(`${name} didn't take the message (${a.status}).`);
}

/** Posts to every channel this workspace has connected. A message that doesn't get through isn't repeated: by tomorrow it's old news. */
export async function postNews(organizationId: string, n: News, origin?: string): Promise<void> {
  const to = await prisma.integration.findMany({ where: { organizationId, key: { in: CHAT_KEYS }, status: "CONNECTED" }, select: { id: true, key: true, name: true, config: true } });
  await Promise.all(to.map(async x => {
    const c = unseal(x.config);
    let wrong: string | null = null;
    try { if (!c) throw new ConnectorError("The saved address can't be opened any more. Enter it again."); await say(x.key, c, n, `${publicBaseUrl(origin)}${n.path}`); } catch (e) { wrong = plainly(e, x.name); }
    await prisma.integration.update({ where: { id: x.id }, data: wrong ? { errorCount: { increment: 1 }, lastError: wrong } : { syncCount: { increment: 1 }, lastSyncAt: new Date(), lastError: null } });
    await prisma.integrationLog.create({ data: { integrationId: x.id, level: wrong ? "ERROR" : "SUCCESS", event: wrong ? "SYNC_ERROR" : "SYNC_SUCCESS", message: wrong ? `"${n.title}" wasn't posted. ${wrong}` : `Posted "${n.title}"` } });
  }));
}
/** The same, once the current answer has gone out. */
export function tellChannel(organizationId: string, n: News, origin?: string): void {
  const go = () => postNews(organizationId, n, origin).catch(e => console.error("[chat] not posted:", errorDetail(e)));
  try { after(go); } catch { /* not answering a request, e.g. in a script */ }
}
