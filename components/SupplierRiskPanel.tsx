"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ShieldAlert, ShieldCheck, Plus } from "lucide-react";

type Finding = { id: string; domain: string; severity: string; description: string; status: string; dueDate: string | null; escalatedAt: string | null; evidenceNote: string | null; owner: { name: string } | null };
type Exception = { id: string; domain: string | null; justification: string; status: string; expiresAt: string | null; requestedBy: { name: string }; approvedBy: { name: string } | null };

const DOMAINS = ["Sanctions & compliance", "Anti-bribery & corruption", "Financial", "Operational & business continuity", "Information security & cyber", "Data privacy", "ESG & human rights", "Legal & regulatory", "Geopolitical & country", "Reputational", "Concentration & fourth-party", "General"];
const SEV_COLOR: Record<string, string> = { LOW: "bg-gray-100 text-gray-500", MEDIUM: "bg-amber-50 text-amber-700", HIGH: "bg-orange-50 text-orange-700", CRITICAL: "bg-red-50 text-red-700" };
const input = "border border-gray-200 rounded-lg px-2 py-1.5 text-[11px] outline-none";

/** Findings, exceptions, the business-critical flag and the sanctions-confirm knock-out — the
 *  parts of the risk framework that need a person to act, not just a computed score. */
export function SupplierRiskPanel({ supplierId, canManage, businessCritical, sanctionsConfirmed, dueDiligenceLevel, nextReassessmentDue, knockOut, escalated, onChanged }: {
  supplierId: string; canManage: boolean; businessCritical: boolean; sanctionsConfirmed: boolean;
  dueDiligenceLevel: string | null; nextReassessmentDue: string | null; knockOut: string | null; escalated: string | null;
  onChanged: () => void;
}) {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [exceptions, setExceptions] = useState<Exception[]>([]);
  const [showFindingForm, setShowFindingForm] = useState(false);
  const [showExcForm, setShowExcForm] = useState(false);
  const [f, setF] = useState({ domain: DOMAINS[0], severity: "MEDIUM", description: "", dueDate: "" });
  const [x, setX] = useState({ domain: "", justification: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [fr, xr] = await Promise.all([fetch(`/api/suppliers/${supplierId}/findings`), fetch(`/api/suppliers/${supplierId}/exceptions`)]);
    if (fr.ok) setFindings((await fr.json()).findings);
    if (xr.ok) setExceptions((await xr.json()).exceptions);
  }, [supplierId]);
  useEffect(() => { load(); }, [load]);

  async function createFinding() {
    setErr(null); setBusy(true);
    const r = await fetch(`/api/suppliers/${supplierId}/findings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, dueDate: f.dueDate || undefined }) });
    setBusy(false);
    if (!r.ok) { setErr((await r.json().catch(() => null))?.error ?? "Couldn't save"); return; }
    setF({ domain: DOMAINS[0], severity: "MEDIUM", description: "", dueDate: "" }); setShowFindingForm(false); load();
  }
  async function closeFinding(id: string) {
    const note = prompt("Evidence that this is closed:");
    if (!note) return;
    await fetch(`/api/suppliers/${supplierId}/findings/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CLOSED", evidenceNote: note }) });
    load();
  }
  async function requestException() {
    setErr(null); setBusy(true);
    const r = await fetch(`/api/suppliers/${supplierId}/exceptions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ domain: x.domain || undefined, justification: x.justification }) });
    setBusy(false);
    if (!r.ok) { setErr((await r.json().catch(() => null))?.error ?? "Couldn't save"); return; }
    setX({ domain: "", justification: "" }); setShowExcForm(false); load();
  }
  async function decideException(id: string, decision: "APPROVE" | "REJECT") {
    await fetch(`/api/suppliers/${supplierId}/exceptions/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
    load();
  }
  async function toggleCritical() {
    await fetch(`/api/suppliers/${supplierId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessCritical: !businessCritical }) });
    onChanged();
  }
  async function confirmSanctions(confirmed: boolean) {
    const reason = prompt(confirmed ? "Reason this is a confirmed sanctions/debarment match (for the audit trail):" : "Reason for clearing this:");
    if (!reason) return;
    const r = await fetch(`/api/suppliers/${supplierId}/sanctions-confirm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed, reason }) });
    if (r.ok) onChanged(); else setErr((await r.json().catch(() => null))?.error ?? "Couldn't save");
  }

  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-500 uppercase tracking-wide flex items-center gap-1.5"><ShieldAlert className="size-3.5" />Risk lifecycle</p>
        <div className="flex items-center gap-3 text-[10px] text-gray-500">
          {dueDiligenceLevel && <span>DD level <b className="text-gray-700">{dueDiligenceLevel.replace("_", " + ").toLowerCase()}</b></span>}
          {nextReassessmentDue && <span>Reassessment due <b className="text-gray-700">{new Date(nextReassessmentDue).toLocaleDateString()}</b></span>}
        </div>
      </div>

      {knockOut && <div className="flex gap-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"><ShieldAlert className="size-3.5 shrink-0 mt-0.5" />{knockOut}</div>}
      {escalated && !knockOut && <div className="flex gap-2 text-[11px] text-orange-700 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2"><AlertTriangle className="size-3.5 shrink-0 mt-0.5" />{escalated}</div>}
      {err && <p className="text-[11px] text-red-600">{err}</p>}

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-gray-600"><input type="checkbox" checked={businessCritical} onChange={toggleCritical} /> Business-critical / single-source</label>
          {sanctionsConfirmed
            ? <button onClick={() => confirmSanctions(false)} className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg hover:bg-emerald-50"><ShieldCheck className="size-3" />Clear sanctions confirmation</button>
            : <button onClick={() => confirmSanctions(true)} className="flex items-center gap-1 text-[10px] font-semibold text-red-700 border border-red-200 px-2.5 py-1.5 rounded-lg hover:bg-red-50"><ShieldAlert className="size-3" />Confirm sanctions/debarment match</button>}
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-[11px] font-semibold text-gray-600">Findings {findings.length > 0 && `(${findings.filter(f => f.status !== "CLOSED").length} open)`}</p>
          {canManage && <button onClick={() => setShowFindingForm(v => !v)} className="flex items-center gap-1 text-[10px] font-semibold text-[#1A2A52] border border-[#1A2A52]/20 px-2 py-1 rounded-lg hover:bg-[#1A2A52]/5"><Plus className="size-3" />Open finding</button>}
        </div>
        {showFindingForm && (
          <div className="grid grid-cols-2 gap-2 mb-3 p-3 bg-gray-50 rounded-xl">
            <select value={f.domain} onChange={e => setF({ ...f, domain: e.target.value })} className={input}>{DOMAINS.map(d => <option key={d}>{d}</option>)}</select>
            <select value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })} className={input}>{["LOW", "MEDIUM", "HIGH", "CRITICAL"].map(s => <option key={s}>{s}</option>)}</select>
            <input value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} type="date" className={`${input} col-span-2`} />
            <textarea value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="What's wrong, and what needs to happen" className={`${input} col-span-2`} rows={2} />
            <button onClick={createFinding} disabled={busy || f.description.trim().length < 5} className="col-span-2 bg-[#1A2A52] text-white text-[11px] font-semibold rounded-lg py-1.5 disabled:opacity-50">Save finding</button>
          </div>
        )}
        {findings.length === 0 ? <p className="text-[11px] text-gray-400">No findings on file.</p> : (
          <div className="space-y-1.5">{findings.map(fd => (
            <div key={fd.id} className="flex items-start gap-2 px-3 py-2 bg-gray-50 rounded-lg">
              <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${SEV_COLOR[fd.severity]}`}>{fd.severity}</span>
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-gray-700">{fd.domain} — {fd.description}</p>
                <p className="text-[10px] text-gray-400">{fd.status}{fd.dueDate && ` · due ${new Date(fd.dueDate).toLocaleDateString()}`}{fd.escalatedAt && " · escalated (overdue)"}{fd.owner && ` · ${fd.owner.name}`}</p>
              </div>
              {canManage && fd.status !== "CLOSED" && <button onClick={() => closeFinding(fd.id)} className="text-[10px] text-gray-400 hover:text-emerald-600 shrink-0">Close</button>}
            </div>
          ))}</div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-[11px] font-semibold text-gray-600">Risk exceptions</p>
          <button onClick={() => setShowExcForm(v => !v)} className="flex items-center gap-1 text-[10px] font-semibold text-[#1A2A52] border border-[#1A2A52]/20 px-2 py-1 rounded-lg hover:bg-[#1A2A52]/5"><Plus className="size-3" />Request exception</button>
        </div>
        {showExcForm && (
          <div className="grid grid-cols-1 gap-2 mb-3 p-3 bg-gray-50 rounded-xl">
            <select value={x.domain} onChange={e => setX({ ...x, domain: e.target.value })} className={input}><option value="">General</option>{DOMAINS.map(d => <option key={d}>{d}</option>)}</select>
            <textarea value={x.justification} onChange={e => setX({ ...x, justification: e.target.value })} placeholder="Business justification for accepting this risk" className={input} rows={2} />
            <button onClick={requestException} disabled={busy || x.justification.trim().length < 10} className="bg-[#1A2A52] text-white text-[11px] font-semibold rounded-lg py-1.5 disabled:opacity-50">Submit request</button>
          </div>
        )}
        {exceptions.length === 0 ? <p className="text-[11px] text-gray-400">No exceptions requested.</p> : (
          <div className="space-y-1.5">{exceptions.map(ex => (
            <div key={ex.id} className="flex items-start gap-2 px-3 py-2 bg-gray-50 rounded-lg">
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-gray-700">{ex.domain ?? "General"} — {ex.justification}</p>
                <p className="text-[10px] text-gray-400">{ex.status} · requested by {ex.requestedBy.name}{ex.approvedBy && ` · decided by ${ex.approvedBy.name}`}{ex.expiresAt && ` · expires ${new Date(ex.expiresAt).toLocaleDateString()}`}</p>
              </div>
              {canManage && ex.status === "PENDING" && <div className="flex gap-1 shrink-0">
                <button onClick={() => decideException(ex.id, "APPROVE")} className="text-[10px] text-emerald-600 hover:underline">Approve</button>
                <button onClick={() => decideException(ex.id, "REJECT")} className="text-[10px] text-red-500 hover:underline">Reject</button>
              </div>}
            </div>
          ))}</div>
        )}
      </div>
    </div>
  );
}
