import { diffLines } from "@/lib/diff";

const NEAR = 2; // unchanged lines kept around each change, so it can be read in place

/** What changed between two texts, leaving out the parts that didn't. */
export function TextChanges({ before, after }: { before: string; after: string }) {
  const lines = diffLines(before, after);
  if (!lines) return <p className="text-sm text-gray-600">These two are too long to compare line by line.</p>;
  if (lines.every(l => l.type === "same")) return <p className="text-sm text-gray-600">The text is the same.</p>;
  const keep = lines.map((_, i) => lines.slice(Math.max(0, i - NEAR), i + NEAR + 1).some(l => l.type !== "same"));
  const out: React.ReactNode[] = [];
  let skipped = 0;
  const gap = (key: number) => { if (skipped) out.push(<p key={`gap${key}`} className="py-2 text-xs text-gray-500">{skipped} unchanged line{skipped === 1 ? "" : "s"}</p>); skipped = 0; };
  lines.forEach((l, i) => {
    if (!keep[i]) { skipped++; return; }
    gap(i);
    if (l.type === "same") out.push(<p key={i} className="min-h-5 text-gray-600">{l.text}</p>);
    else if (!l.text.trim()) return;
    else if (l.type === "add") out.push(<p key={i} className="my-0.5 rounded-sm bg-emerald-50 px-2 text-emerald-950"><ins className="no-underline"><span className="sr-only">Added: </span>{l.text}</ins></p>);
    else out.push(<p key={i} className="my-0.5 rounded-sm bg-red-50 px-2 text-red-900"><del><span className="sr-only">Removed: </span>{l.text}</del></p>);
  });
  gap(lines.length);
  return <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{out}</div>;
}
