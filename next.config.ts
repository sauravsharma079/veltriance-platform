import type { NextConfig } from "next";

// Baseline browser protections for every response. No script-src CSP yet: Next's inline bootstrap needs
// per-request nonces, so that ships with the SSO work rather than half-configured here.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The PDF report reads its fonts and cover picture from disk, so they have to travel with the route.
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: { "/api/analytics/export": ["./lib/analytics/fonts/*", "./lib/analytics/cover.jpg"] },
  // The app used to live under /dashboard. Links in old emails, bookmarks and notifications still point there.
  async redirects() {
    return [
      { source: "/dashboard", destination: "/home", permanent: true },
      { source: "/dashboard/admin/:path*", destination: "/settings/:path*", permanent: true },
      { source: "/dashboard/:path*", destination: "/:path*", permanent: true },
      { source: "/signup", destination: "/create-organization", permanent: true },
    ];
  },
  async headers() { return [{ source: "/:path*", headers: securityHeaders }]; },
};
export default nextConfig;
