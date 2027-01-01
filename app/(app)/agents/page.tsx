"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, Loader2 } from "lucide-react";
import { request } from "@/lib/request";
import { day } from "@/lib/format";
import { describeAction } from "@/lib/agents/describe";
import { Err, primary, secondary, textButton } from "@/components/FormParts";
import { Heading } from "@/components/RecordPage";

type LastRun = { status: string; summary: string | null; startedAt: string };
type AgentInfo = { key: string; title: string; description: string; stage: string; starts: string; ai: boolean; launch: { label: string; href: string } | null; licensed: boolean; lastRun: LastRun | null };
type Stage = { key: string; title: string; rules: string[]; people: string; licensed: boolean };
type Action = { id: string; agentKey: string; tool: string; input: Record<string, unknown>; rationale: string | null; createdAt: string; decidedById: string | null };
type Run = { id: string; agentKey: string; trigger: string; status: string; summary: string | null; error: string | null; steps: { thought: string }[] | null; startedAt: string };
type Page = { autonomy: string; canConfigure: boolean; llm: { configured: boolean }; stages: Stage[]; agents: AgentInfo[] };

const FREEDOM = [
  { value: "SUGGEST", label: "Ask me first", text: "Nothing is sent or changed until you approve it." },
  { value: "ACT_NOTIFY", label: "Act, then tell me", text: "Agents act on their own. You get one email a day with what they did." },
  { value: "AUTO", label: "Fully automatic", text: "Agents act on their own. What they did is listed here." },
];
const RESULT: Record<string, string> = { COMPLETED: "Done", WAITING_HUMAN: "Waiting for you", RUNNING: "Working now", FAILED: "Didn't finish" };
const STARTED: Record<string, string> = { MANUAL: "started by someone", SCHEDULE: "daily run", EVENT: "started by itself" };
const when = (d: string) => `${day(new Date(d))}, ${new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
const said = async (res: Response, otherwise: string) => (await res.json().catch(() => null))?.error ?? otherwise;

export default function AgentsPage() {
  const [page, setPage] = useState<Page | null>(null);
  const [blocked, setBlocked] = useState("");
  const [waiting, setWaiting] = useState<Action[]>([]);
  const [done, setDone] = useState<Action[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await request("/api/agents");
    if (!res.ok) { setBlocked(await said(res, "Agents aren't available for your account.")); return; }
    const get = (url: string) => request(url).then((r): Promise<{ actions?: Action[]; runs?: Run[] }> => (r.ok ? r.json() : Promise.resolve({})));
    const [p, a, e, r] = await Promise.all([res.json(), get("/api/agents/actions"), get("/api/agents/actions?status=EXECUTED"), get("/api/agents/runs")]);
    const week = Date.now() - 7 * 86_400_000;
    setWaiting(a.actions ?? []); setDone((e.actions ?? []).filter((x: Action) => new Date(x.createdAt).getTime() > week)); setRuns(r.runs ?? []);
    setPage(p);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function act(id: string, url: string, method: string, body: unknown, otherwise: string) {
    setBusy(id); setError("");
    const res = await request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => null);
    // An approved action can still fail when it's carried out, and a run can end badly.
    const problem = !res.ok ? j?.error ?? otherwise : j?.action?.status === "FAILED" ? j.action.error : j?.run?.status === "FAILED" ? j.run.error : "";
    await load();
    setError(problem ?? ""); setBusy("");
  }

  if (blocked) return <div className="max-w-xl p-8"><h1 className="text-2xl font-semibold text-gray-900">Agents</h1><p className="mt-2 text-sm text-gray-500">{blocked}</p></div>;
  if (!page) return <div className="p-8 text-sm text-gray-500">Loading…</div>;
  const name = (key: string) => page.agents.find(a => a.key === key)?.title ?? "An agent";

  return (
    <div className="max-w-5xl space-y-10 p-4 sm:p-8">
      <header>
        <h1 className="text-2xl font-semibold text-gray-900">Agents</h1>
        <p className="mt-1 text-sm text-gray-600">
          {waiting.length ? `${waiting.length} ${waiting.length === 1 ? "decision is" : "decisions are"} waiting for you.` : "Nothing is waiting for you."} {done.length > 0 && `${done.length === 50 ? "50 or more things" : done.length === 1 ? "1 thing" : `${done.length} things`} done in the last 7 days.`}
        </p>
        {!page.llm.configured && <p className="mt-3 rounded-lg bg-brand-soft px-4 py-3 text-sm text-gray-700">AI isn&apos;t set up on this site yet. Agents that work by rule still run.</p>}
        {error && <div className="mt-3"><Err>{error}</Err></div>}
      </header>

      {waiting.length > 0 && (
        <section>
          <Heading>Waiting for you</Heading>
          <ul className="mt-3 divide-y divide-gray-100 rounded-xl border border-brand/25 bg-white">
            {waiting.map(a => {
              const d = describeAction(a);
              return (
                <li key={a.id} className="gap-6 p-5 sm:flex sm:items-start sm:justify-between">
                  <div className="min-w-0 text-sm">
                    <p className="break-words font-medium text-gray-900">{d.title}</p>
                    {a.rationale && <p className="mt-0.5 break-words text-gray-500">{a.rationale}</p>}
                    {d.body && (d.body.length > 280
                      ? <details className="mt-2"><summary className="cursor-pointer text-brand">Read it in full</summary><p className="mt-2 whitespace-pre-wrap break-words text-gray-700">{d.body}</p></details>
                      : <p className="mt-2 whitespace-pre-wrap break-words text-gray-700">{d.body}</p>)}
                    {d.long && <details className="mt-2"><summary className="cursor-pointer text-brand">Read the proposed text</summary><p className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 text-gray-700">{d.long}</p></details>}
                    {d.note && <p className="mt-2 text-gray-500">{d.note}</p>}
                    <p className="mt-2 text-xs text-gray-500">{name(a.agentKey)}, {when(a.createdAt)}{d.href && <> · <Link href={d.href} className="text-brand underline-offset-2 hover:underline">{d.open}</Link></>}</p>
                  </div>
                  <div className="mt-4 flex shrink-0 gap-2 sm:mt-0">
                    <button disabled={!!busy} onClick={() => act(a.id, `/api/agents/actions/${a.id}`, "POST", { decision: "reject" }, "Your decision wasn't saved. Please try again")} className={secondary}>{d.reject}</button>
                    <button disabled={!!busy} onClick={() => act(a.id, `/api/agents/actions/${a.id}`, "POST", { decision: "approve" }, "Your decision wasn't saved. Please try again")} className={primary}>{busy === a.id ? "Working…" : d.approve}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <Heading>How a purchase runs</Heading>
        <ol className="mt-4">
          {page.stages.map((s, i) => (
            <li key={s.key} className={`relative flex gap-4 pb-8 last:pb-0 ${s.licensed ? "" : "opacity-60"}`}>
              {i < page.stages.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[13px] top-8 w-0.5 bg-brand/20" />}
              <span aria-hidden="true" className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.licensed ? "bg-brand text-white" : "bg-gray-200 text-gray-600"}`}>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <h3 className="pt-0.5 text-sm font-semibold text-gray-900">{s.title}</h3>
                {!s.licensed ? <p className="mt-1 text-sm text-gray-600">Not in your plan.</p> : (
                  <div className="mt-2 grid gap-x-8 gap-y-4 lg:grid-cols-[2fr_3fr]">
                    <div className="text-sm">
                      <ul className="space-y-1.5">{s.rules.map(r => <li key={r} className="flex gap-2 text-gray-700"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />{r}</li>)}</ul>
                      <p className="mt-3 text-gray-500">Left to you: <span className="text-gray-900">{s.people.charAt(0).toLowerCase() + s.people.slice(1)}</span></p>
                    </div>
                    <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                      {page.agents.filter(a => a.stage === s.key && a.licensed).map(a => {
                        const mine = waiting.filter(w => w.agentKey === a.key).length;
                        return (
                          <li key={a.key} className="p-4 text-sm">
                            <div className="flex items-start justify-between gap-4">
                              <p className="font-medium text-gray-900">{a.title}{mine > 0 && <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand">{mine} waiting</span>}</p>
                              {a.launch ? <Link href={a.launch.href} aria-label={a.launch.label} className={`${textButton} inline-flex shrink-0 items-center gap-1`}>Open <ArrowRight aria-hidden="true" className="size-3.5" /></Link>
                                : <button disabled={!!busy || (a.ai && !page.llm.configured)} onClick={() => act(a.key, `/api/agents/${a.key}/run`, "POST", {}, "The agent couldn't run. Please try again")} aria-label={`Run ${a.title} now`} className={`${textButton} inline-flex shrink-0 items-center gap-1`}>{busy === a.key && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}{busy === a.key ? "Working…" : "Run now"}</button>}
                            </div>
                            <p className="mt-1 text-gray-600">{a.description}</p>
                            <p className="mt-2 text-xs text-gray-500">Starts: {a.starts.charAt(0).toLowerCase() + a.starts.slice(1)}. {a.ai ? "Uses AI." : "Works by rule."}</p>
                            {a.lastRun && <p className="mt-1 line-clamp-2 break-words text-xs text-gray-500">Last run {when(a.lastRun.startedAt)}: {a.lastRun.status === "FAILED" ? "didn't finish" : a.lastRun.summary ?? "working now"}</p>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <Heading>How much agents may do alone</Heading>
        <div role="radiogroup" aria-label="How much agents may do alone" className="mt-3 grid gap-3 sm:grid-cols-3">
          {FREEDOM.map(o => (
            <button key={o.value} role="radio" aria-checked={page.autonomy === o.value} disabled={!page.canConfigure || !!busy} onClick={() => act("freedom", "/api/agents/settings", "PUT", { autonomy: o.value }, "The setting wasn't saved. Please try again")}
              className={`rounded-xl border p-4 text-left ${page.autonomy === o.value ? "border-brand bg-brand-soft" : "border-gray-200 bg-white enabled:hover:border-brand/40"}`}>
              <span className="block text-sm font-medium text-gray-900">{o.label}</span><span className="mt-1 block text-sm text-gray-600">{o.text}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-gray-600">Whatever you choose, awarding a supplier, returning an invoice, and anything a supplier would see in a contract negotiation always wait for you. Advice for your own team is saved without asking.{!page.canConfigure && " Only an admin can change this."}</p>
      </section>

      {done.length > 0 && (
        <section>
          <Heading>Done in the last 7 days</Heading>
          <ul className="mt-3 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
            {done.slice(0, 15).map(a => { const d = describeAction(a); return (
              <li key={a.id} className="px-5 py-3"><p className="break-words text-gray-900">{d.href ? <Link href={d.href} className="underline-offset-2 hover:underline">{d.title}</Link> : d.title}</p><p className="text-xs text-gray-500">{name(a.agentKey)}, {when(a.createdAt)}, {a.decidedById ? "after approval" : "on its own"}</p></li>
            ); })}
          </ul>
        </section>
      )}

      {runs.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-base font-semibold text-gray-900"><ChevronRight aria-hidden="true" className="size-4 group-open:rotate-90" />Every run</summary>
          <ul className="mt-3 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
            {runs.map(r => (
              <li key={r.id} className="px-5 py-3">
                <p className="text-gray-900">{name(r.agentKey)} <span className="text-gray-500">· {RESULT[r.status] ?? r.status}</span></p>
                <p className="break-words text-gray-600">{r.error ?? r.summary ?? "Working…"}</p>
                <p className="text-xs text-gray-500">{when(r.startedAt)}, {STARTED[r.trigger] ?? "daily run"}</p>
                {(r.steps?.length ?? 0) > 1 && <details className="mt-1"><summary className="cursor-pointer text-xs text-brand">See its reasoning</summary><ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-gray-600">{r.steps!.map((s, i) => <li key={i} className="break-words">{s.thought}</li>)}</ol></details>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
