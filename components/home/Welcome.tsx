"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp } from "lucide-react";
import { Scene } from "@/components/home/Scene";

type Part = "morning" | "day" | "evening";
const partOf = (h: number): Part => (h >= 4 && h < 11 ? "morning" : h >= 11 && h < 17 ? "day" : "evening");
const HELLO: Record<Part, string> = { morning: "Good morning", day: "Good afternoon", evening: "Good evening" };
const stay = () => () => {};

/** The top of the home page: who you are, what needs you, and one box to say what you want. */
export function Welcome({ name, where, needs, needsLine, examples, ask }: { name: string; /** Their department and company. */ where: string; needs: number; needsLine: string; examples: string[]; /** Off when purchase requests aren't in the plan. */ ask: boolean }) {
  const router = useRouter(), box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(""), [going, setGoing] = useState(false);
  // The server doesn't know what time it is where someone is, so it says hello and the browser makes it precise.
  const part = useSyncExternalStore<Part | null>(stay, () => partOf(new Date().getHours()), () => null);
  const send = () => { const t = text.trim(); if (!t || going) return; setGoing(true); router.push(`/intake?say=${encodeURIComponent(t.slice(0, 1500))}`); };
  return (
    <header data-part={part ?? "day"} className="scene relative isolate overflow-hidden rounded-2xl border border-brand-tint">
      <Scene className="absolute inset-0 -z-10 size-full" />
      <div className="px-5 pb-28 pt-8 md:px-10 md:pb-32 md:pt-11">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-gray-900 md:text-4xl">{part ? HELLO[part] : "Hello"}, {name}</h1>
        <p className="mt-1.5 text-sm text-gray-700">{where}</p>
        {ask && (
          <form onSubmit={e => { e.preventDefault(); send(); }} className="mt-6 max-w-2xl rounded-2xl border border-white bg-white p-2 shadow-[0_10px_34px_-14px_rgb(24_35_58/0.35)] focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
            <label htmlFor="home-ask" className="sr-only">What do you need?</label>
            <textarea id="home-ask" ref={box} rows={2} value={text} maxLength={1500} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
              placeholder="What do you need? Or ask about a request, an order or a supplier" className="block w-full resize-none bg-transparent px-3 pt-2 text-base leading-relaxed text-gray-900 outline-none placeholder:text-gray-500" />
            <div className="flex mt-1.5 items-end justify-between gap-3 pl-1">
              <div className="flex min-w-0 flex-wrap gap-1.5 pb-0.5">{examples.map(x => <button key={x} type="button" onClick={() => { setText(x); box.current?.focus(); }} className="rounded-full bg-brand-soft px-3 py-1 text-left text-xs text-gray-700 transition-colors hover:bg-brand-tint hover:text-brand">{x}</button>)}</div>
              <button type="submit" disabled={!text.trim() || going} aria-label="Send" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-40"><ArrowUp className="size-4.5" strokeWidth={2.5} /></button>
            </div>
          </form>
        )}
        <p className="mt-5 w-fit rounded-lg bg-white/85 px-3 py-1.5 text-sm text-gray-800">{needs > 0 ? <Link href="#waiting" className="hover:text-brand"><b className="font-semibold">{needs === 1 ? "1 thing needs you" : `${needs} things need you`}</b><span className="text-gray-600">: {needsLine}</span></Link> : "Nothing needs you right now"}</p>
      </div>
    </header>
  );
}
