import type { Level, Profile } from "@/lib/tprm/exposure";
import { questionsFor } from "@/lib/tprm/questions";
import { shortfall, type Answers } from "@/lib/tprm/score";

const SAID = { YES: "Yes", PARTLY: "Partly", NO: "No", NA: "Doesn't apply" };
/** What was asked and what they said, by area. An answer that falls short stands out. */
export function AnswerList({ profile, exposure, answers, open }: { profile: Profile; exposure: Level; answers: Answers; open?: boolean }) {
  const all = questionsFor(profile, exposure);
  return (
    <div className="divide-y divide-gray-100">
      {[...new Set(all.map(q => q.area))].map(area => { const mine = all.filter(q => q.area === area), short = mine.filter(q => shortfall(q, answers[q.id])).length; return (
        <details key={area} open={open} className="group py-3">
          <summary className="flex cursor-pointer items-baseline justify-between gap-4 text-sm"><span className="font-medium text-gray-900">{area}</span><span className={short ? "text-amber-800" : "text-gray-500"}>{short ? `${short} of ${mine.length} fall${short === 1 ? "s" : ""} short` : `${mine.length} answered well`}</span></summary>
          <dl className="mt-2 space-y-3 text-sm">{mine.map(q => { const a = answers[q.id], miss = shortfall(q, a); return <div key={q.id} className="grid gap-x-6 sm:grid-cols-[minmax(0,1fr)_9rem]"><dt className="text-gray-600">{q.text}</dt><dd className={`sm:text-right ${miss ? "font-medium text-amber-800" : "text-gray-900"}`}>{a ? SAID[a.a] : "Not answered"}</dd>{a?.note && <dd className="break-words border-l-2 border-gray-200 pl-3 text-gray-700 sm:col-span-2">{a.note}</dd>}</div>; })}</dl>
        </details>
      ); })}
    </div>
  );
}
