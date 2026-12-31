import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Progress } from "@/components/RecordPage";
import { TonePill } from "@/components/StatusPill";
import type { Found } from "@/lib/assistant/types";

const link = "font-medium text-brand underline-offset-2 hover:underline";

/** What the assistant says, laid out to be scanned: the sentence first, then the numbers, the records and what to do. */
export function Answer({ a, onAsk, onGo }: { a: Found; /** Left out where a follow-up can't be asked. */ onAsk?: (q: string) => void; onGo?: () => void }) {
  return (
    <div className="space-y-3.5 text-sm leading-relaxed text-gray-900">
      <p className="whitespace-pre-line break-words">{a.text}</p>
      {!!a.counts?.length && (
        <ul className="flex flex-wrap gap-2">
          {a.counts.map(c => {
            const inside = <><span className={`font-semibold tabular-nums ${c.n ? "text-gray-900" : "text-gray-500"}`}>{c.n}</span> <span className="text-gray-600">{c.label}</span></>;
            return <li key={c.label}>{c.href ? <Link href={c.href} onClick={onGo} className="block rounded-lg border border-gray-200 px-2.5 py-1 transition-colors hover:border-brand hover:bg-brand-soft">{inside}</Link> : <span className="block rounded-lg border border-gray-200 px-2.5 py-1">{inside}</span>}</li>;
          })}
        </ul>
      )}
      {!!a.steps?.length && (
        <ol className="space-y-2">
          {a.steps.map((s, i) => <li key={i} className="flex gap-2.5"><span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span><span className="min-w-0 break-words">{s}</span></li>)}
        </ol>
      )}
      {!!a.items?.length && (
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {a.items.map((x, i) => (
            <li key={i} className="py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 break-words">{x.href ? <Link href={x.href} onClick={onGo} className={link}>{x.label}</Link> : <span className="font-medium">{x.label}</span>}</p>
                {x.value && <p className="shrink-0 tabular-nums">{x.value}</p>}
              </div>
              {x.detail && <p className="break-words text-gray-600">{x.detail}</p>}
              {x.status && <p className="mt-1"><TonePill {...x.status} /></p>}
            </li>
          ))}
        </ul>
      )}
      {!!a.facts?.length && (
        <dl className="space-y-1.5">
          {a.facts.map(([k, v]) => <div key={k} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3"><dt className="break-words text-gray-600">{k}</dt><dd className="break-words">{v}</dd></div>)}
        </dl>
      )}
      {!!a.journey?.length && <Progress items={a.journey.map((s, i) => ({ ...s, key: String(i) }))} />}
      {a.note && <p className="break-words text-gray-600">{a.note}</p>}
      {a.links.length > 0 && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
          {a.links.map(l => <li key={l.href}><Link href={l.href} onClick={onGo} className={`inline-flex items-center gap-1 ${link}`}>{l.label}<ArrowRight aria-hidden="true" className="size-3.5" /></Link>{l.detail && <p className="text-gray-600">{l.detail}</p>}</li>)}
        </ul>
      )}
      {onAsk && !!a.next?.length && <Suggestions qs={a.next} onAsk={onAsk} />}
    </div>
  );
}

export function Suggestions({ qs, onAsk }: { qs: string[]; onAsk: (q: string) => void }) {
  return <ul aria-label="You could ask" className="flex flex-wrap gap-2">{qs.map(q => <li key={q}><button type="button" onClick={() => onAsk(q)} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-left text-sm text-gray-900 transition-colors hover:border-brand hover:bg-brand-soft">{q}</button></li>)}</ul>;
}
