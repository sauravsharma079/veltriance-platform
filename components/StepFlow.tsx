import { Fragment } from "react";
import { ArrowRight } from "lucide-react";

/** Who approves, in order: arrows between turns, and a stack where several are asked at once. */
export function StepFlow({ turns }: { turns: { title: string; who?: string }[][] }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-3">
      {turns.map((turn, i) => (
        <Fragment key={i}>
          {i > 0 && <li aria-hidden="true"><ArrowRight className="size-4 text-gray-400" /></li>}
          <li className={turn.length > 1 ? "rounded-xl border border-dashed border-gray-300 p-2" : ""}>
            {turn.length > 1 && <p className="px-1 pb-1.5 text-xs text-gray-500">At the same time</p>}
            <div className="space-y-1.5">{turn.map((s, j) => <div key={j} className="max-w-60 rounded-lg border border-gray-200 bg-white px-3 py-2"><p className="break-words text-sm font-medium text-gray-900">{s.title}</p>{s.who && <p className="break-words text-xs text-gray-600">{s.who}</p>}</div>)}</div>
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
