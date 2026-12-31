import type { Metadata } from "next";
import { cookies } from "next/headers";
import { BrandMark } from "@/components/BrandMark";
import { LicenceControls, OperatorSignIn, OperatorSignOut } from "@/components/OperatorActions";
import { TonePill } from "@/components/StatusPill";
import { extendedTrial, licenceStatus } from "@/lib/licence-status";
import { MODULE_CATALOG, planLabel } from "@/lib/license-catalog";
import { isOperatorSession, operatorPageReady, OPERATOR_COOKIE } from "@/lib/operator";
import { prisma } from "@/lib/prisma";
import { TRIAL_PLAN } from "@/lib/trial";

export const metadata: Metadata = { title: "Workspaces · Ocriwa", robots: { index: false, follow: false } };

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** For whoever runs Ocriwa: every customer workspace and its licence. */
export default async function PlatformPage() {
  if (!isOperatorSession((await cookies()).get(OPERATOR_COOKIE)?.value)) return <OperatorSignIn ready={operatorPageReady()} />;

  const orgs = await prisma.organization.findMany({
    select: {
      id: true, name: true, slug: true, createdAt: true, plan: true, licensedModules: true, licenseExpiresAt: true, seatLimit: true,
      _count: { select: { users: true } },
      users: { where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, take: 1, select: { name: true, email: true } },
    },
  });
  const rows = orgs.map(o => ({ ...o, status: licenceStatus(o) }))
    .sort((a, b) => a.status.rank - b.status.rank || (a.licenseExpiresAt?.getTime() ?? Infinity) - (b.licenseExpiresAt?.getTime() ?? Infinity) || a.name.localeCompare(b.name));
  const trials = rows.filter(r => r.status.rank === 2).length, paused = rows.filter(r => r.status.rank < 2).length;

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-8">
          <span className="flex items-center gap-3 text-sm font-semibold text-gray-900"><BrandMark className="size-7" />Ocriwa</span>
          <OperatorSignOut />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <h1 className="text-2xl font-semibold text-gray-900">Workspaces</h1>
        <p className="mt-1 text-sm text-gray-600">{rows.length} in total, {trials} on a trial, {paused} paused because the licence ended</p>
        <ul className="mt-6 space-y-3">
          {rows.map(o => (
            <li key={o.id} className="rounded-xl border border-gray-200 bg-white p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="break-words text-base font-semibold text-gray-900">{o.name}</h2><TonePill {...o.status} />
              </div>
              <p className="mt-0.5 break-words text-sm text-gray-500">{o.slug} · created {day(o.createdAt)}{o.users[0] && ` · ${o.users[0].name}, ${o.users[0].email}`}</p>
              <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[1fr_1fr_1fr_2fr]">
                <div><dt className="text-gray-500">Plan</dt><dd className="font-medium text-gray-900">{planLabel(o.plan)}</dd></div>
                <div><dt className="text-gray-500">Last day</dt><dd className="font-medium text-gray-900">{o.licenseExpiresAt ? day(o.licenseExpiresAt) : "No end date"}</dd></div>
                <div><dt className="text-gray-500">Users</dt><dd className="font-medium text-gray-900">{o._count.users}{o.seatLimit ? ` of ${o.seatLimit}` : ", no limit"}</dd></div>
                <div><dt className="text-gray-500">Includes</dt><dd className="text-gray-700">{o.licensedModules.map(m => MODULE_CATALOG[m].label).join(", ")}</dd></div>
              </dl>
              <LicenceControls
                slug={o.slug} name={o.name} plan={o.plan} modules={o.licensedModules} seatLimit={o.seatLimit} usersNow={o._count.users}
                endsOn={o.licenseExpiresAt?.toISOString().slice(0, 10) ?? ""} extendTo={o.plan === TRIAL_PLAN ? extendedTrial(o.licenseExpiresAt).toISOString() : null}
              />
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
