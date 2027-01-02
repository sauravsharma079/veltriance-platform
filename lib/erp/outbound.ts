import https from "node:https";
import http from "node:http";
import dns from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

// Requests to an address a customer typed in. They leave from our server, so they may only go to public
// addresses, and a redirect is reported rather than followed: a sign-in page answering "OK" isn't a success.

const internal = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) internal.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) internal.addSubnet(net, bits, "ipv6");

export function isInternalAddress(ip: string): boolean {
  const v = isIP(ip);
  return v === 0 || internal.check(ip, v === 6 ? "ipv6" : "ipv4");
}

export class OutboundError extends Error {}

// Checked at the moment of connecting, so a name can't resolve to one address for the check and another for the request.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return callback(err, "", 0);
    if (!found.length || found.some(a => isInternalAddress(a.address))) return callback(new OutboundError("that address is on a private network, which Ocriwa can't reach"), "", 0);
    if (options.all) return callback(null, found);
    callback(null, found[0].address, found[0].family);
  });
};

const REASONS: Record<string, string> = {
  ENOTFOUND: "that address doesn't exist", EAI_AGAIN: "that address couldn't be looked up", ECONNREFUSED: "it refused the connection",
  ECONNRESET: "it closed the connection", ETIMEDOUT: "it didn't answer in time", ABORT_ERR: "it didn't answer in time",
  CERT_HAS_EXPIRED: "its security certificate has expired", DEPTH_ZERO_SELF_SIGNED_CERT: "its security certificate isn't trusted",
  SELF_SIGNED_CERT_IN_CHAIN: "its security certificate isn't trusted", UNABLE_TO_VERIFY_LEAF_SIGNATURE: "its security certificate isn't trusted",
  ERR_TLS_CERT_ALTNAME_INVALID: "its security certificate is for a different address",
};

type Options = { method: "GET" | "POST" | "PUT" | "PATCH"; headers?: Record<string, string>; body?: string; timeoutMs?: number; allowInternal?: boolean };

export type Answer = { status: number; text: string; /** Where a new record was put, when they say. */ location?: string };
/** Resolves with whatever the other side answered; rejects with an OutboundError in plain words when it gave no answer. */
export function sendOutbound(address: string, { method, headers = {}, body, timeoutMs = 15000, allowInternal = false }: Options): Promise<Answer> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try { url = new URL(address); } catch { return reject(new OutboundError("that isn't a full web address")); }
    if (url.protocol !== "https:" && url.protocol !== "http:") return reject(new OutboundError("the address must start with https://"));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!allowInternal && isIP(host) && isInternalAddress(host)) return reject(new OutboundError("that address is on a private network, which Ocriwa can't reach"));

    const fail = (e: NodeJS.ErrnoException) => reject(e instanceof OutboundError ? e : new OutboundError(REASONS[e.code ?? ""] ?? "the connection failed"));
    const req = (url.protocol === "https:" ? https : http).request(url, {
      method, signal: AbortSignal.timeout(timeoutMs), agent: false,
      headers: { ...headers, ...(body !== undefined && { "Content-Length": String(Buffer.byteLength(body)) }) },
      ...(!allowInternal && { lookup: publicLookup }),
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { if (text.length < 65536) text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text, ...(res.headers.location && { location: res.headers.location }) }));
      res.on("error", fail);
    });
    req.on("error", fail);
    req.end(body);
  });
}
