import { publicBaseUrl } from "@/lib/contracts";

// Every workspace is used at the shared address. It can also have its own ("acme.app…"), which works only once the domain's
// DNS and hosting are set up for it, so we look before telling anyone to use it.

const seen = new Map<string, { works: boolean; at: number }>();
const AGAIN_MS = 10 * 60_000;

export async function addressesOf(slug: string): Promise<{ shared: string; own: string | null }> {
  const shared = publicBaseUrl().replace("https://", ""), own = `${slug}.${shared}`, known = seen.get(own);
  if (known && Date.now() - known.at < AGAIN_MS) return { shared, own: known.works ? own : null };
  let works = false;
  try {
    const r = await fetch(`https://${own}/api/address`, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(2500) });
    works = r.ok && (await r.json()).workspace === slug;
  } catch { /* no such address yet */ }
  seen.set(own, { works, at: Date.now() });
  return { shared, own: works ? own : null };
}
