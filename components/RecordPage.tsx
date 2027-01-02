import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Check, X } from "lucide-react";
import type { JourneyItem } from "@/lib/requisition-journey";

// The pieces a request and an order page are both built from.

export const Heading = ({ children }: { children: ReactNode }) => <h2 className="text-base font-semibold text-gray-900">{children}</h2>;
export const Panel = ({ title, children }: { title: string; children: ReactNode }) => <section className="rounded-xl border border-brand/25 bg-white p-5"><Heading>{title}</Heading>{children}</section>;

export function Progress({ items }: { items: JourneyItem[] }) {
  return (
    <ol className="mt-4">
      {items.map((s, i) => (
        <li key={s.key} aria-current={s.state === "now" ? "step" : undefined} className="relative flex gap-3 pb-5 last:pb-0">
          {i < items.length - 1 && <span aria-hidden="true" className={`absolute bottom-0 left-[9px] top-5 w-0.5 ${s.state === "done" ? "bg-brand" : "bg-gray-200"}`} />}
          <span aria-hidden="true" className={`relative mt-px flex size-5 shrink-0 items-center justify-center rounded-full ${s.state === "done" ? "bg-brand text-white" : s.state === "now" ? "border-[5px] border-brand bg-white" : s.state === "stopped" ? "bg-red-600 text-white" : "border-2 border-gray-300 bg-white"}`}>
            {s.state === "done" && <Check className="size-3" strokeWidth={3} />}{s.state === "stopped" && <X className="size-3" strokeWidth={3} />}
          </span>
          <div className="min-w-0 text-sm">
            <p className={s.state === "next" ? "text-gray-500" : "font-medium text-gray-900"}>{s.href ? <Link href={s.href} className="text-brand underline-offset-2 hover:underline">{s.title}</Link> : s.title}</p>
            {s.detail && <p className="break-words text-gray-500">{s.detail}</p>}
            {s.note && <p className="mt-1 break-words text-gray-500">{s.note}</p>}
            {s.quote && <p className="mt-1 break-words text-gray-700">“{s.quote}”</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** What to know before deciding. */
export function Facts({ facts }: { facts: { text: string; warn: boolean }[] }) {
  return (
    <ul className="mt-3 space-y-2">
      {facts.map((f, i) => (
        <li key={i} className="flex gap-2.5 text-sm">
          {f.warn ? <AlertTriangle aria-label="Warning" className="mt-0.5 size-4 shrink-0 text-amber-600" /> : <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-good" />}
          <span className={f.warn ? "text-gray-900" : "text-gray-600"}>{f.text}</span>
        </li>
      ))}
    </ul>
  );
}
