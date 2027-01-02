import type { IntegrationDef, Sends } from "@/lib/integrations-catalog";

export const KIND: Record<Sends, string> = { SUPPLIER: "suppliers", ORDER: "orders", INVOICE: "approved invoices", NEWS: "news" };
/** When each kind of record goes across, by itself. */
export const WHEN: Record<Sends, string> = {
  SUPPLIER: "When someone approves them, and again when their details change or they're blocked. Bank accounts aren't included.",
  ORDER: "When an order goes to its supplier, and again when it's changed. Its supplier goes first if they aren't there yet.",
  INVOICE: "When an invoice is approved, by a person or because everything matched. Its supplier goes first if they aren't there yet.",
  NEWS: "When a request needs approval or has been decided, an order goes out, an invoice doesn't match, or a supplier is ready for review.",
};
const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}`);
/** Pure: "Suppliers, orders and approved invoices". */
export const sendsText = (d: Pick<IntegrationDef, "sends">) => { const t = list(d.sends.map(k => KIND[k])); return t === "news" ? "Posts news in a channel" : t[0].toUpperCase() + t.slice(1); };

export type State = "on" | "trouble" | "paused" | "off";
/** Pure: how a connection is doing, in one word and a colour. */
export function stateOf(row: { status: string; lastError: string | null } | null | undefined): { state: State; label: string; tone: "good" | "waiting" | "quiet" } {
  if (!row || row.status === "DISCONNECTED") return { state: "off", label: "Not connected", tone: "quiet" };
  if (row.status !== "CONNECTED") return { state: "paused", label: "Paused", tone: "quiet" };
  return row.lastError ? { state: "trouble", label: "Needs a look", tone: "waiting" } : { state: "on", label: "Connected", tone: "good" };
}
