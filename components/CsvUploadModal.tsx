"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Err, primary, secondary, textButton } from "@/components/FormParts";
import { REFRESHING } from "@/components/useAction";
import { parseCsv, toCsv } from "@/lib/csv";
import { request } from "@/lib/request";

export type CsvUploadConfig = {
  title: string; description: string; endpoint: string; extraBody?: Record<string, unknown>;
  /** The names the server reads. People see them as words, and any spelling of those words is recognised. */
  headers: string[]; requiredHeaders: string[]; exampleRows: string[][]; templateName: string;
};
type Result = { created?: number; updated?: number; skipped?: number; errors?: string[] };
type Sheet = { name: string; rows: Record<string, string>[]; unknown: string[] };

const MOST = 2000;
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (h: string) => { const s = h.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return s[0].toUpperCase() + s.slice(1); };
const list = (hs: string[]) => hs.map(words).join(", ");

export default function CsvUploadModal({ config: c, onClose, onSuccess }: { config: CsvUploadConfig; onClose: () => void; onSuccess?: (r: Result) => void }) {
  const router = useRouter(), dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null), [result, setResult] = useState<Result | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);

  async function read(f: File | undefined) {
    if (!f) return;
    setSheet(null); setResult(null); setError(null);
    if (/\.(xlsx?|numbers|ods)$/i.test(f.name)) return setError("That's a spreadsheet file. In your spreadsheet program, save it as CSV first.");
    if (f.size > 5_000_000) return setError("That file is larger than 5 MB. Split it into smaller ones.");
    const { headers, rows } = parseCsv(await f.text()), known = new Map(c.headers.map(h => [key(h), h]));
    const missing = c.requiredHeaders.filter(r => !headers.some(h => key(h) === key(r)));
    if (missing.length) return setError(`These columns are missing: ${list(missing)}. Check the first row, or start from the example file.`);
    if (rows.length === 0) return setError("There's nothing below the headings.");
    if (rows.length > MOST) return setError(`That's ${rows.length.toLocaleString("en-GB")} rows. Upload at most 2,000 at a time.`);
    setSheet({ name: f.name, unknown: headers.filter(h => !known.has(key(h))), rows: rows.map(r => Object.fromEntries(Object.entries(r.cells).flatMap(([h, v]) => { const k = known.get(key(h)); return k ? [[k, v]] : []; }))) });
  }
  function example() {
    const url = URL.createObjectURL(new Blob(["\uFEFF" + toCsv([c.headers.map(words), ...c.exampleRows])], { type: "text/csv" })), a = document.createElement("a");
    a.href = url; a.download = `${c.templateName}.csv`; a.click();
    URL.revokeObjectURL(url);
  }
  async function send() {
    if (!sheet) return;
    setBusy(true); setError(null);
    try {
      const r = await request(c.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: sheet.rows, ...c.extraBody }) }), d = await r.json().catch(() => null) as (Result & { error?: string }) | null;
      if (!r.ok || !d) setError(d?.error ?? "The upload didn't go through. Please try again.");
      else { setResult(d); setSheet(null); router.refresh(); window.dispatchEvent(new Event(REFRESHING)); onSuccess?.(d); }
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    setBusy(false);
  }

  const n = sheet?.rows.length ?? 0, columns = sheet ? c.headers.filter(h => h in sheet.rows[0]) : [], errors = result?.errors ?? [];
  const done = result && [result.created && `${result.created} added`, result.updated && `${result.updated} updated`, result.skipped && `${result.skipped} already there, so left alone`].filter(Boolean).join(", ");
  return (
    <dialog ref={dialog} aria-labelledby="csv-title" onClose={onClose} onCancel={e => { if (busy) e.preventDefault(); }} className="m-auto max-h-[90dvh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto rounded-xl bg-white p-6 text-left backdrop:bg-ink/50">
      <h2 id="csv-title" className="text-lg font-semibold text-gray-900">{c.title}</h2>
      <p className="mt-1 text-sm text-gray-600">{c.description}</p>
      {result ? (
        <div role="status" className="mt-5">
          <p className="text-base font-medium text-gray-900">{done ? `${done[0].toUpperCase()}${done.slice(1)}.` : "Nothing was added."}</p>
          {errors.length > 0 && <><p className="mt-4 text-sm font-medium text-red-700">{errors.length === 1 ? "1 row wasn't saved" : `${errors.length} rows weren't saved`}</p><ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto rounded-lg border border-gray-200 p-3 text-sm text-gray-900">{errors.map((e, i) => <li key={i} className="break-words">{e}</li>)}</ul></>}
        </div>
      ) : (
        <>
          <div onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); read(e.dataTransfer.files[0]); }} className="mt-5 rounded-lg border border-dashed border-gray-300 px-5 py-6 text-sm">
            <p className="break-words text-gray-900">{sheet ? `${sheet.name}: ${n} ${n === 1 ? "row" : "rows"}` : "Drop a CSV file here, or choose one. Up to 2,000 rows."}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2"><button type="button" disabled={busy} onClick={() => input.current?.click()} className={secondary}>{sheet ? "Choose another file" : "Choose a file"}</button><button type="button" onClick={example} className={textButton}>Download an example file</button></div>
            <input ref={input} type="file" accept=".csv,text/csv" aria-label="CSV file" className="hidden" onChange={e => { read(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          <p className="mt-3 text-sm text-gray-600">Columns needed: {list(c.requiredHeaders)}.{c.headers.length > c.requiredHeaders.length && ` Optional: ${list(c.headers.filter(h => !c.requiredHeaders.includes(h)))}.`}</p>
          {sheet && sheet.unknown.length > 0 && <p className="mt-2 break-words text-sm text-gray-900">These columns aren&apos;t used: {sheet.unknown.join(", ")}.</p>}
          {sheet && <div className="mt-4 overflow-x-auto rounded-lg border border-gray-200"><table className="w-full text-left text-sm"><thead><tr className="border-b border-gray-200 text-gray-600">{columns.map(h => <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">{words(h)}</th>)}</tr></thead><tbody>{sheet.rows.slice(0, 3).map((r, i) => <tr key={i} className="border-b border-gray-100 last:border-0">{columns.map(h => <td key={h} className="max-w-48 truncate px-3 py-2 text-gray-900">{r[h]}</td>)}</tr>)}</tbody></table>{n > 3 && <p className="border-t border-gray-100 px-3 py-2 text-sm text-gray-600">and {n - 3} more</p>}</div>}
        </>
      )}
      <Err>{error}</Err>
      <div className="mt-6 flex flex-wrap gap-2.5">
        {result ? <><button onClick={() => dialog.current?.close()} className={primary}>Done</button><button onClick={() => setResult(null)} className={secondary}>Upload another file</button></>
          : <><button disabled={!sheet || busy} onClick={send} className={primary}>{busy ? "Uploading…" : sheet ? `Upload ${n} ${n === 1 ? "row" : "rows"}` : "Upload"}</button><button disabled={busy} onClick={() => dialog.current?.close()} className={secondary}>Cancel</button></>}
      </div>
    </dialog>
  );
}
