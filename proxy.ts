import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { TENANT_HEADER } from "@/lib/constants";
import { rateLimit, limitFor } from "@/lib/rate-limit";

// Documented in .env.example / README.md as the switch for "going live with
// real client subdomains" — falls back to the actual production host so this
// keeps working even if that env var was never set in Vercel.
const ROOT_DOMAIN = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "app.veltriance.com").replace(/^https?:\/\//, "").toLowerCase();

/**
 * The workspace a request's address names: "acme.app.veltriance.com" -> "acme". Empty on the shared address, in local
 * development and on Vercel's own addresses, where the workspace is the signed-in person's (see lib/tenant.ts).
 */
function resolveSlug(hostname: string): string {
  const host = hostname.toLowerCase(), under = (root: string) => (host.endsWith(`.${root}`) ? host.slice(0, -(root.length + 1)) : "");
  const slug = under("localhost") || under(ROOT_DOMAIN);
  return slug === "www" ? "" : slug;
}

export async function proxy(req: NextRequest) {
  const rule = limitFor(req.nextUrl.pathname, req.method);
  if (rule) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    const r = rateLimit(`${rule.name}:${ip}`, rule.limit, rule.windowMs);
    if (!r.ok) return NextResponse.json({ error: "Too many requests — please wait a moment and try again." }, { status: 429, headers: { "Retry-After": String(r.retryAfterSec) } });
  }
  // Pages and routes read the workspace from the request, so it has to be set there, before the request is passed on. Set on
  // the response it only reaches the browser. This also overwrites anything the caller sent under the same name.
  req.headers.set(TENANT_HEADER, resolveSlug((req.headers.get("host") ?? "").split(":")[0]));
  let response = NextResponse.next({ request: req });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return req.cookies.getAll(); },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          response = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
