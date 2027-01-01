"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Err, primary } from "@/components/FormParts";
import type { Answer, Answers } from "@/lib/tprm/score";

export type Asked = { id: string; area: string; text: string; help?: string; /** Whether "partly" is a sensible answer. */ partly: boolean };
const WORDS: [Answer["a"], string][] = [["YES", "Yes"], ["PARTLY", "Partly"], ["NO", "No"], ["NA", "Doesn't apply"]];

/** The questions, one area after another. Answers save themselves a few seconds after each change, so nobody loses work. */
export function Questions({ asked, start, save, submit, submitLabel, children }: { asked: Asked[]; start: Answers; save: (changed: Answers) => Promise<string | null>; submit: (changed: Answers) => Promise<string | null>; submitLabel: string; children?: React.ReactNode }) {
  const [answers, setAnswers] = useState<Answers>(start), [state, setState] = useState<"idle" | "waiting" | "saving" | "saved">("idle"), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [missing, setMissing] = useState(false);
  const changed = useRef<Answers>({}), timer = useRef<ReturnType<typeof setTimeout> | null>(null), keep = useRef(save);
  useEffect(() => { keep.current = save; });
  const areas = [...new Set(asked.map(q => q.area))], done = asked.filter(q => answers[q.id]).length;

  async function flush() {
    timer.current = null;
    const now = changed.current; changed.current = {};
    if (!Object.keys(now).length) return;
    setState("saving");
    const wrong = await keep.current(now);
    if (wrong) { changed.current = { ...now, ...changed.current }; setError(wrong); setState("idle"); } else { setError(null); setState(Object.keys(changed.current).length ? "waiting" : "saved"); }
  }
  function set(id: string, next: Partial<Answer>) {
    const now = { ...answers[id], ...next } as Answer;
    setAnswers(a => ({ ...a, [id]: now }));
    if (!now.a) return; // a note on its own isn't an answer
    changed.current = { ...changed.current, [id]: now }; setState("waiting");
    timer.current ??= setTimeout(flush, 4000);
  }
  // Leaving the page part-way still keeps what was just typed.
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden" && timer.current) { clearTimeout(timer.current); flush(); } };
    document.addEventListener("visibilitychange", away);
    return () => { document.removeEventListener("visibilitychange", away); if (timer.current) { clearTimeout(timer.current); flush(); } };
  }, []);
  async function finish() {
    if (done < asked.length) { setMissing(true); document.getElementById(`q-${asked.find(q => !answers[q.id])!.id}`)?.scrollIntoView({ block: "center" }); return; }
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    setBusy(true); const now = changed.current; changed.current = {};
    const wrong = await submit(now);
    if (wrong) { changed.current = { ...now, ...changed.current }; setError(wrong); }
    setBusy(false);
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-1 bg-canvas px-1 pb-3 pt-2">
        <div className="flex items-baseline justify-between gap-4 text-sm"><p className="font-medium text-gray-900">{done} of {asked.length} answered</p><p role="status" className="text-gray-500">{state === "saving" || state === "waiting" ? "Saving…" : state === "saved" ? "Saved" : ""}</p></div>
        <div role="progressbar" aria-label="How many are answered" aria-valuenow={done} aria-valuemin={0} aria-valuemax={asked.length} className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-200"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(done / Math.max(1, asked.length)) * 100}%` }} /></div>
      </div>
      <div className="space-y-5">
        {areas.map(area => { const mine = asked.filter(q => q.area === area), left = mine.filter(q => !answers[q.id]).length; return (
          <section key={area} className="rounded-xl border border-gray-200 bg-white px-5 pb-1 pt-4 sm:px-6">
            <h2 className="flex items-center justify-between gap-4 text-base font-semibold text-gray-900">{area}{left === 0 ? <span className="flex items-center gap-1 text-sm font-normal text-good"><Check aria-hidden="true" className="size-4" />Done</span> : <span className="text-sm font-normal text-gray-500">{left} left</span>}</h2>
            <div className="mt-2 divide-y divide-gray-100">
              {mine.map(q => { const a = answers[q.id], note = !!a && (!!a.note || (q.partly ? a.a === "PARTLY" || a.a === "NO" || (a.a === "YES" && !!q.help) : a.a === "YES")); return (
                <fieldset key={q.id} id={`q-${q.id}`} className="scroll-mt-24 py-4">
                  <legend className="float-left w-full text-sm text-gray-900">{q.text}</legend>
                  {q.help && <p className="clear-both pt-0.5 text-sm text-gray-500">{q.help}</p>}
                  <div className="clear-both flex flex-wrap gap-2 pt-2.5">{WORDS.filter(([v]) => q.partly || v !== "PARTLY").map(([v, l]) => <label key={v} className={`cursor-pointer rounded-lg border px-3.5 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${a?.a === v ? "border-brand bg-brand-tint font-medium text-brand" : "border-gray-300 text-gray-700 hover:border-gray-400"}`}><input type="radio" name={q.id} checked={a?.a === v} onChange={() => set(q.id, { a: v })} className="sr-only" />{l}</label>)}</div>
                  {note && <label className="mt-3 block text-sm text-gray-600">Note (optional)<textarea rows={2} maxLength={1000} value={a?.note ?? ""} onChange={e => set(q.id, { note: e.target.value })} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand" /></label>}
                  {missing && !a && <p role="alert" className="mt-2 text-sm text-red-700">This one still needs an answer.</p>}
                </fieldset>
              ); })}
            </div>
          </section>
        ); })}
        {children}
      </div>
      <Err>{error}</Err>
      <div className="mt-6 flex flex-wrap items-center gap-4"><button type="button" disabled={busy} onClick={finish} className={primary}>{busy ? "Sending…" : submitLabel}</button>{done < asked.length && <p className="text-sm text-gray-600">{asked.length - done} still to answer</p>}</div>
    </div>
  );
}
