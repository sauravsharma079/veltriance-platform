import { errorMessage } from "@/lib/errors";
import { isAppPage } from "@/lib/nav";

export type LoadProblem = "failed" | "signed-out";
export const LOAD_PROBLEM = "veltriance:load-problem";
const tell = (what: LoadProblem) => window.dispatchEvent(new CustomEvent(LOAD_PROBLEM, { detail: what }));
const answer = (error: string, status: number) => new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });

/**
 * fetch for our own pages. It always comes back with an answer that can be read as JSON: a lost connection, or a server
 * that broke before it could reply properly, becomes `{ error }` in plain words. When something the page needed to
 * load fails, it also says so in a banner (components/LoadProblem.tsx), so missing data never looks like no data.
 */
export async function request(url: string, init?: RequestInit): Promise<Response> {
  const loading = !init?.method || init.method.toUpperCase() === "GET";
  let res: Response;
  try { res = await fetch(url, init); }
  catch (e) {
    if (init?.signal?.aborted) throw e;
    if (loading) tell("failed");
    return answer("Couldn't reach the server. Check your connection and try again", 503);
  }
  if (loading && res.status >= 500) tell("failed");
  // Only inside the app: a supplier's portal and the emailed links are normally opened without signing in.
  if (loading && res.status === 401 && isAppPage(window.location.pathname)) tell("signed-out");
  if (res.ok || res.headers.get("content-type")?.includes("application/json")) return res;
  return answer(res.status === 413 ? "That's too large to send" : errorMessage(null), res.status);
}
