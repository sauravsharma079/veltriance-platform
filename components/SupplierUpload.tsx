"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AskReason, Err, primary, secondary, textButton } from "@/components/FormParts";
import { Warn } from "@/components/IntakeAssistant";
import { useAction } from "@/components/useAction";
import { parseCsv, toCsv, type CsvRow } from "@/lib/csv";
import { errorMessage } from "@/lib/errors";
import { request } from "@/lib/request";

type Row = { line: number; name: string; result: "new" | "site" | "duplicate" | "mistake"; why?: string; site?: string; of?: string };
type Report = { ignored: string[]; bank: boolean; rows: Row[] };
const GROUPS = [{ key: "new", label: "New", tone: "text-good" }, { key: "site", label: "More sites", tone: "text-good" }, { key: "mistake", label: "To correct", tone: "text-red-700" }, { key: "duplicate", label: "Already have", tone: "text-gray-900" }] as const;
const SHOWN = 200, MAX = 2000;
const them = (n: number) => `${n} supplier${n === 1 ? "" : "s"}`, places = (n: number) => `${n} site${n === 1 ? "" : "s"}`;

/** Choose a file, see exactly what would happen with every row, then send the new ones to a colleague. */
export function SupplierUpload({ template, approvers }: { template: string[]; approvers: string[] }) {
  const router = useRouter(), { run, error, setError, busy } = useAction(), pick = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; headers: string[]; rows: CsvRow[] } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [group, setGroup] = useState<Row["result"]>("new");
  const [checking, setChecking] = useState(false);

  async function choose(f: File | undefined) {
    if (!f) return;
    setReport(null); setFile(null); setError(null);
    if (/\.(xlsx?|ods|numbers)$/i.test(f.name)) return setError("That's a spreadsheet file. In Excel, Numbers or Google Sheets, save or download it as CSV, then choose that.");
    if (f.size > 4_000_000) return setError("That file is too big. Split it into lists of up to 2,000 suppliers.");
    setChecking(true);
    try {
      const { headers, rows } = parseCsv(await f.text());
      if (rows.length === 0) return setError("There are no suppliers in that file. The first row has to be headings, with one supplier in each row below.");
      if (rows.length > MAX) return setError(`That's ${rows.length.toLocaleString("en")} rows. Split it into lists of up to 2,000 suppliers.`);
      const res = await request("/api/suppliers/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: f.name, headers, rows }) });
      const r = await res.json().catch(() => null) as (Report & { error?: string }) | null;
      if (!res.ok || !r?.rows) return setError(r?.error ?? "I couldn't check that file. Please try again.");
      setFile({ name: f.name, headers, rows }); setReport(r);
      setGroup(GROUPS.find(g => r.rows.some(x => x.result === g.key))!.key);
    } catch (e) { setError(errorMessage(e)); }
    finally { setChecking(false); if (pick.current) pick.current.value = ""; }
  }
  function download() {
    const example: Record<string, string> = { name: "Example Supplies Ltd", site: "Mumbai office", code: "SUP-201", category: "IT Hardware", contactEmail: "orders@example.com", contactName: "Amit Verma", city: "Mumbai", country: "India", paymentTerms: "Net 30", currency: "INR" };
    const url = URL.createObjectURL(new Blob(["\uFEFF" + toCsv([template, template.map(h => example[h] ?? "")])], { type: "text/csv" })), a = document.createElement("a");
    a.href = url; a.download = "ocriwa_suppliers_template.csv"; a.click(); URL.revokeObjectURL(url);
  }

  const of = (k: string) => report?.rows.filter(r => r.result === k) ?? [], fresh = of("new").length, sites = of("site").length, some = fresh + sites, what = [fresh > 0 && them(fresh), sites > 0 && places(sites)].filter(Boolean).join(" and ") || them(0), groups = GROUPS.filter(g => g.key !== "site" || sites > 0), rows = of(group), alone = approvers.length === 0;
  return (
    <div className="mt-6 max-w-3xl">
      {alone && <div className="mb-5"><Warn as="p">Nobody else here can approve suppliers yet, and a list always needs a second person. You can check a file now, but an Admin has to add someone to Procurement before you can send it.</Warn></div>}
      <div onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); choose(e.dataTransfer.files[0]); }} className="rounded-xl border border-dashed border-gray-300 bg-white p-6">
        <p className="text-sm text-gray-900">{file ? <><span className="break-all font-medium">{file.name}</span>, {file.rows.length} row{file.rows.length === 1 ? "" : "s"}</> : "Choose a CSV file, or drop it here. One supplier in each row, up to 2,000."}</p>
        {!file && <p className="mt-1 text-sm text-gray-600">If a supplier has several sites, give each one a row with the supplier&apos;s name and the site&apos;s name.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
          <input ref={pick} type="file" accept=".csv,.txt,.xlsx,.xls" aria-label="CSV file" className="sr-only" tabIndex={-1} onChange={e => choose(e.target.files?.[0])} />
          <button disabled={checking || busy} onClick={() => pick.current?.click()} className={file ? secondary : primary}>{checking ? "Checking…" : file ? "Choose another file" : "Choose a file"}</button>
          <button onClick={download} className={textButton}>Download a template</button>
        </div>
      </div>
      <Err>{error}</Err>

      {report && file && (
        <section className="mt-8">
          <div role="tablist" aria-label="What was found" className={`grid gap-2.5 ${groups.length > 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
            {groups.map(g => <button key={g.key} role="tab" aria-selected={group === g.key} onClick={() => setGroup(g.key)} className={`rounded-xl border bg-white px-4 py-3 text-left transition-colors ${group === g.key ? "border-brand ring-1 ring-brand" : "border-gray-200 hover:border-gray-300"}`}><span className={`block text-xl font-semibold ${g.tone}`}>{of(g.key).length}</span><span className="block text-sm text-gray-600">{g.label}</span></button>)}
          </div>
          {(report.bank || report.ignored.length > 0) && <div className="mt-4"><Warn as="p">{report.bank && "Bank details are never taken from a file. "}These columns aren&apos;t used: {report.ignored.join(", ")}.</Warn></div>}
          <p className="mt-4 text-sm text-gray-600">{{ new: "These will be added once a colleague approves.", site: "These belong to a supplier on file or further up the list, and are added to them once a colleague approves.", mistake: "These are left out. Correct them in your file and choose it again to include them.", duplicate: "These are left out, because they're already on file or appear twice in the list." }[group]}</p>
          {rows.length === 0 ? <p className="mt-3 text-sm text-gray-500">None.</p> : (
            <ul className="mt-3 max-h-96 divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200 bg-white">
              {rows.slice(0, SHOWN).map(r => <li key={r.line} className="flex gap-4 px-4 py-2.5 text-sm"><span className="w-14 shrink-0 text-gray-500">Row {r.line}</span><span className="min-w-0"><span className="block break-words font-medium text-gray-900">{r.site ? `${r.of}, ${r.site}` : r.name || "No name"}</span>{r.why && <span className={`block break-words ${r.result === "mistake" ? "text-red-700" : "text-gray-600"}`}>{r.why}</span>}</span></li>)}
            </ul>
          )}
          {rows.length > SHOWN && <p className="mt-2 text-sm text-gray-500">Showing the first {SHOWN} of {rows.length}.</p>}
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button disabled={busy || some === 0 || alone} onClick={async () => { const r = await run("send", { url: "/api/suppliers/upload", body: { fileName: file.name, headers: file.headers, rows: file.rows, submit: true } }); if (r) router.push(`/dashboard/suppliers/upload/${r.id}`); }} className={primary}>{busy ? "Sending…" : `Send ${what} for approval`}</button>
            {!alone && some > 0 && <p className="text-sm text-gray-600">{approvers.length > 3 ? "The others in Procurement and your Admins are" : `${approvers.join(", ").replace(/, ([^,]*)$/, " and $1")} ${approvers.length === 1 ? "is" : "are"}`} emailed.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

/** Approve the whole list, turn it down, or take back your own. */
export function DecideUpload({ id, mine, count, what }: { id: string; mine: boolean; count: number; what: string }) {
  const { run, error, busy } = useAction(), url = `/api/suppliers/upload/${id}`;
  return (
    <div className="mt-4">
      <Err>{error}</Err>
      <div className="flex flex-wrap items-start gap-2.5">
        {mine ? <button disabled={busy} onClick={() => run("withdraw", { url, body: { approve: false } })} className={secondary}>{busy ? "Withdrawing…" : "Withdraw this list"}</button> : <>
          <button disabled={busy || count === 0} onClick={() => run("approve", { url, body: { approve: true } })} className={primary}>{busy ? "Approving…" : count === 1 ? `Approve ${what}` : `Approve all ${count}`}</button>
          <AskReason label="Turn down" red title="Turn down this list?" note="Nobody on it is added. Whoever uploaded it is told why, and can send a corrected one." submit="Turn down" call={{ url, body: { approve: false } }} />
        </>}
      </div>
    </div>
  );
}
