import Link from "next/link";
import { RiskPill, TonePill } from "@/components/StatusPill";
import { day } from "@/lib/format";
import { EXPOSURE_WORDS, LEVELS } from "@/lib/tprm/exposure";
import { Exposure } from "@/components/risk/Meter";
import { concern } from "@/lib/tprm/standing";

const TINT = { fine: "bg-gray-50 text-gray-700", watch: "bg-amber-50 text-amber-900", act: "bg-red-50 text-red-800" };
/** Every supplier placed by how much harm they could do and how well it's under control. */
export function RiskMap({ rows, href }: { rows: { exposure: string | null; riskLevel: string | null }[]; href: (exposure: string, rating: string) => string }) {
  return (
    <div>
      <table className="w-full table-fixed border-separate border-spacing-1 text-center text-sm">
        <caption className="sr-only">Number of suppliers by exposure and risk rating</caption>
        <thead><tr><td className="w-20" />{LEVELS.map(r => <th key={r} scope="col" className="pb-1 text-xs font-medium text-gray-500">{EXPOSURE_WORDS[r]}</th>)}</tr></thead>
        <tbody>{[...LEVELS].reverse().map(e => <tr key={e}><th scope="row" className="pr-2 text-right text-xs font-medium text-gray-500">{EXPOSURE_WORDS[e]}</th>{LEVELS.map(r => { const n = rows.filter(s => s.exposure === e && s.riskLevel === r).length, c = `block h-12 rounded-md leading-[3rem] ${TINT[concern(e, r)]}`; return <td key={r} className="p-0">{n ? <Link href={href(e, r)} aria-label={`${n} with ${EXPOSURE_WORDS[e].toLowerCase()} exposure and ${EXPOSURE_WORDS[r].toLowerCase()} risk`} className={`${c} text-base font-semibold outline-none ring-inset hover:ring-2 hover:ring-brand focus-visible:ring-2 focus-visible:ring-brand`}>{n}</Link> : <span className={c} />}</td>; })}</tr>)}</tbody>
      </table>
      <p className="mt-1 flex justify-between gap-4 pl-20 text-xs text-gray-500"><span>Well controlled</span><span>Poorly controlled</span></p>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">{([["fine", "Keep an eye on"], ["watch", "Improve"], ["act", "Act now"]] as const).map(([k, l]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-3 rounded-sm border border-gray-200 ${TINT[k]}`} />{l}</li>)}</ul>
    </div>
  );
}

export const wordFor = (score: number) => (score >= 75 ? "Critical" : score >= 50 ? "High" : score >= 25 ? "Medium" : "Low");
/** A score out of 100, where longer is riskier. */
export const Bar = ({ score }: { score: number }) => <span aria-hidden="true" className="relative block h-2 rounded-full bg-gray-100"><span className={`block h-2 rounded-full ${score >= 50 ? "bg-red-400" : score >= 25 ? "bg-amber-400" : "bg-brand-light"}`} style={{ width: `${Math.max(3, score)}%` }} /></span>;

/** How the rating has moved. Each point is a change, so the line steps rather than slopes. */
export function Trend({ points, now }: { points: { at: Date; score: number; level: string }[]; now: Date }) {
  if (points.length < 2) return <p className="mt-2 text-sm text-gray-600">{points.length ? `Rated ${points[0].score} since ${day(points[0].at)}. Changes will show here.` : "Changes to the rating will show here."}</p>;
  const W = 560, H = 150, L = 36, R = 12, T = 10, B = 24, from = points[0].at.getTime(), to = Math.max(now.getTime(), points[points.length - 1].at.getTime()), x = (d: Date) => L + ((d.getTime() - from) / Math.max(1, to - from)) * (W - L - R), y = (s: number) => T + (1 - s / 100) * (H - T - B);
  const line = points.map((p, i) => (i ? `H${x(p.at)}V${y(p.score)}` : `M${x(p.at)} ${y(p.score)}`)).join("") + `H${W - R}`, last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The rating went from ${points[0].score} on ${day(points[0].at)} to ${last.score} on ${day(last.at)}`} className="mt-3 w-full max-w-2xl">
      {[0, 25, 50, 75, 100].map(s => <g key={s}><line x1={L} x2={W - R} y1={y(s)} y2={y(s)} className="stroke-gray-200" strokeWidth={1} /><text x={L - 6} y={y(s) + 3.5} textAnchor="end" className="fill-gray-500 text-[10px] max-sm:text-[17px]">{s}</text></g>)}
      <path d={line} fill="none" strokeWidth={2} className="stroke-brand" />
      {points.map(p => <g key={p.at.toISOString()}><circle cx={x(p.at)} cy={y(p.score)} r={4} strokeWidth={2} className="fill-brand stroke-white" /><circle cx={x(p.at)} cy={y(p.score)} r={12} fill="transparent"><title>{`${day(p.at)}: ${p.score} out of 100, ${wordFor(p.score).toLowerCase()} risk`}</title></circle></g>)}
      <text x={L} y={H - 5} className="fill-gray-500 text-[10px] max-sm:text-[17px]">{day(points[0].at)}</text><text x={W - R} y={H - 5} textAnchor="end" className="fill-gray-500 text-[10px] max-sm:text-[17px]">Today</text>
    </svg>
  );
}
export const SEVERITY: Record<string, { label: string; tone: "quiet" | "waiting" | "bad" }> = { LOW: { label: "Minor", tone: "quiet" }, MEDIUM: { label: "Medium", tone: "waiting" }, HIGH: { label: "Serious", tone: "bad" }, CRITICAL: { label: "Critical", tone: "bad" } };
export { Exposure, RiskPill, TonePill };
