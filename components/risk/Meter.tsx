import { EXPOSURE_WORDS, LEVELS } from "@/lib/tprm/exposure";

/** Exposure is a measure, not a verdict, so it's drawn as a level rather than coloured good or bad. */
export function Exposure({ level, words = true }: { level: string | null; words?: boolean }) {
  const n = level ? LEVELS.indexOf(level as never) + 1 : 0;
  return <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm text-gray-900"><span aria-hidden="true" className="flex items-end gap-0.5">{[1, 2, 3, 4].map(i => <span key={i} style={{ height: 4 + i * 3 }} className={`w-1 rounded-sm ${i <= n ? "bg-brand" : "bg-gray-200"}`} />)}</span>{words && (level ? EXPOSURE_WORDS[level] : <span className="text-gray-500">Not set</span>)}</span>;
}
