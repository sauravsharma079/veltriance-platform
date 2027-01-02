"use client";

import { CURRENCIES } from "@/lib/currencies";
import { day, money } from "@/lib/format";
import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Plus, AlertTriangle, CheckCircle } from "lucide-react";
import { CodeFields, codesFrom, ItemCode, sentCode, useAccountCode, type Chosen } from "@/components/AccountCode";
import { field, secondary, textButton } from "@/components/FormParts";
import { blankLine, lineAmount, LineFields, linePeriod, lineProblem, sentLine, type LineText } from "@/components/LineFields";
import { CouldntLoad } from "@/components/LoadProblem";
import { codeProblem, readCode } from "@/lib/account-codes";
import { DynamicFieldsPanel, CustomFieldDef, FieldAnswers } from "@/components/DynamicFieldsPanel";
import { mergeUnits } from "@/lib/units";
import { request } from "@/lib/request";
import { SitePick } from "@/components/SitePick";
import { suggestSite, type SiteChoice } from "@/lib/supplier-sites";
import { HANDOVER, NextSteps, Warn } from "@/components/IntakeAssistant";
import { isPast } from "@/lib/date-phrase";
import type { Draft } from "@/lib/intake/draft";
import { needsReason } from "@/lib/default-route";
import { howMuch, kindOf } from "@/lib/lines";
import { FIND_SUPPLIER, newSupplierOn } from "@/lib/intake/answers";
import type { Preview } from "@/lib/intake/preview";

type Supplier = { id: string; name: string; contactEmail: string | null; preferred: boolean };
type LookupValue = { code: string; label: string };

const PRIORITIES = [
  { value: "LOW", label: "Low", color: "bg-gray-100 text-gray-600" },
  { value: "MEDIUM", label: "Medium", color: "bg-brand-soft text-brand" },
  { value: "HIGH", label: "High", color: "bg-amber-50 text-amber-700" },
  { value: "CRITICAL", label: "Critical", color: "bg-red-50 text-red-700" },
];

type LineItem = LineText & {
  /** Nobody is chosen: Procurement is asked to find someone. */ find: boolean;
  /** Stays with the item when others are added or removed. */ key: number;
  partNumber: string; category: string; commodity: string; taxRate: string;
  supplierId: string; supplierSearch: string; supplierEmail: string; // a name without an id is someone new
  /** Only when someone picked a site themselves. Otherwise the likeliest one is used. */ siteId: string;
  glAccount: string; costCenter: string; contractReference: string; notes: string;
  /** Only when this item is booked somewhere else than the rest. */ code: Chosen | null;
};
const REST = { partNumber: "", category: "", commodity: "", taxRate: "", supplierId: "", supplierSearch: "", supplierEmail: "", siteId: "", glAccount: "", costCenter: "", contractReference: "", notes: "", code: null, find: false };
let made = 0;
const newLine = (x: Partial<LineItem> = {}): LineItem => ({ ...blankLine(x.service), ...REST, ...x, key: ++made });

const STEPS = ["About it", "Items", "Review and submit"];

export default function IntakeFormPage() {
  return <Suspense fallback={null}><IntakeForm /></Suspense>;
}

function IntakeForm() {
  const router = useRouter();
  const params = useSearchParams(), draftId = params.get("draft"), cloneId = params.get("clone") ?? draftId, handedOver = ["assistant", "catalog"].includes(params.get("from") ?? "");
  const [step, setStep] = useState(0);
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clonedFrom, setClonedFrom] = useState<string | null>(null);

  // Header fields
  const [header, setHeader] = useState({
    title: "", description: "", category: "", commodity: "", priority: "MEDIUM",
    businessUnit: "", department: "", project: "", budget: "",
    costCenter: "", deliveryLocation: "", requiredDate: "",
    currency: "INR", businessJustification: "", policyException: false, policyExceptionNote: "",
  });

  // Category-specific dynamic fields
  const [customFieldAnswers, setCustomFieldAnswers] = useState<FieldAnswers>({});
  const [questionsMissing, setQuestionsMissing] = useState(false);
  const [dynamicFieldDefs, setDynamicFieldDefs] = useState<CustomFieldDef[]>([]);

  // Where it's booked: the chart of accounts first, then its codes.
  const account = useAccountCode({ category: header.category, costCentre: header.costCenter, currency: header.currency }), setChosenCode = account.setChosen;
  const codeMissing = codeProblem(account.charts, account.value);
  const codeText = (c: Chosen | null) => { const w = c ? account.work(c) : account.value, t = readCode(account.charts, { glCoaId: w.chart?.id, glCoding: w.codes }); return t && `${t.words} (${t.codes})`; };

  // Line items
  const [lines, setLines] = useState<LineItem[]>(() => [newLine()]);

  // Reference data
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [choices, setChoices] = useState<Record<string, SiteChoice>>({});
  const siteOf = (l: LineItem) => { const c = choices[l.supplierId]; return c ? c.sites.find(s => s.id === l.siteId) ?? suggestSite(c.sites, { deliverTo: header.deliveryLocation, past: c.past })?.site : undefined; };
  const [categories, setCategories] = useState<LookupValue[]>([]);
  const [departments, setDepartments] = useState<LookupValue[]>([]);
  const [costCenters, setCostCenters] = useState<LookupValue[]>([]);
  const [deliveryAddresses, setDeliveryAddresses] = useState<LookupValue[]>([]);
  const [units, setUnits] = useState<LookupValue[]>([]);
  const [supplierDropdown, setSupplierDropdown] = useState<{ idx: number; open: boolean }>({ idx: -1, open: false });

  // What the server says will happen, and whether it would accept this at all.
  const [preview, setPreview] = useState<Preview | null>(null);
  const [stop, setStop] = useState<string | null>(null);

  useEffect(() => {
    // A copied request brings its own values. One handed over knows its currency, but not where the person works.
    if (!cloneId) request("/api/intake/start").then(r => (r.ok ? r.json() : null)).then(d => d && setHeader(h => ({ ...h, currency: handedOver ? h.currency : d.currency ?? h.currency, department: h.department || d.department || "", businessUnit: h.businessUnit || d.businessUnit || "" })));
    request("/api/suppliers?status=ACTIVE")
      .then(r => r.json())
      .then(d => setSuppliers(d.suppliers ?? []));
    request("/api/suppliers/sites").then(r => (r.ok ? r.json() : null)).then(d => d && setChoices(d.choices ?? {}));
    request("/api/admin/lookups")
      .then(r => r.json())
      .then(d => {
        const all: (LookupValue & { type: string })[] = d.lookups ?? [];
        setCategories(all.filter(l => l.type === "CATEGORY"));
        setDepartments(all.filter(l => l.type === "DEPARTMENT"));
        setCostCenters(all.filter(l => l.type === "COST_CENTER"));
        setDeliveryAddresses(all.filter(l => l.type === "DELIVERY_ADDRESS"));
        setUnits(mergeUnits(all.filter(l => l.type === "UNIT_OF_MEASURE")));
      });
  }, [cloneId, handedOver]);

  // Carrying on from the assistant.
  useEffect(() => {
    if (!handedOver) return;
    let d: Draft | null = null;
    try { d = JSON.parse(sessionStorage.getItem(HANDOVER) ?? "null"); } catch { /* start empty */ }
    if (!d) return;
    const draft = d, s = d.supplier;
    setHeader(h => ({ ...h, title: draft.title ?? "", category: draft.category ?? "", priority: draft.priority, currency: draft.currency, costCenter: draft.costCenter ?? "", deliveryLocation: draft.deliveryLocation ?? "", requiredDate: draft.requiredDate ?? "", businessJustification: draft.reason ?? "", ...(draft.department && { department: draft.department }) }));
    setCustomFieldAnswers(draft.answers);
    setChosenCode({ chartId: draft.chart || null, codes: draft.codes ?? {} });
    if (draft.lines.length) setLines(draft.lines.map(l => newLine({
      description: l.description, partNumber: l.sku ?? "", service: l.service, fixed: l.fixed, unit: l.unit ?? "", quantity: String(l.quantity ?? ""), unitPrice: l.unitPrice == null ? "" : String(l.unitPrice),
      startDate: l.startDate ?? "", endDate: l.endDate ?? "", scope: l.scope ?? "",
      ...(l.supplierId || l.supplierName ? { supplierId: l.supplierId ?? "", siteId: l.siteId ?? "", supplierSearch: l.supplierName ?? "", supplierEmail: l.supplierId ? "" : l.supplierEmail ?? "" }
        : { find: s?.kind === "find", supplierId: s?.kind === "file" ? s.id : "", supplierSearch: s && s.kind !== "find" ? s.name : "", supplierEmail: s?.kind === "new" ? s.email ?? "" : "" }),
    })));
  }, [handedOver, setChosenCode]);

  // Raising a rejected (or any past) request again: pre-fill from it rather than retyping everything.
  // It's a fresh submission — a new requisition number, independently re-checked against today's
  // budgets and policy — not an edit of the original, which stays exactly as it was decided.
  useEffect(() => {
    if (!cloneId) return;
    request(`/api/requisitions/${cloneId}`).then(r => r.ok ? r.json() : null).then(d => {
      const r = d?.requisition;
      if (!r) return;
      setHeader(h => ({
        ...h,
        title: r.title ?? "", description: r.description ?? "", category: r.category ?? "", commodity: r.commodity ?? "",
        priority: r.priority ?? "MEDIUM", businessUnit: r.businessUnit ?? "", department: r.department ?? "", project: r.project ?? "",
        budget: r.budget != null ? String(r.budget) : "", costCenter: r.costCenter ?? "", deliveryLocation: r.deliveryLocation ?? "",
        requiredDate: r.requiredDate && !isPast(new Date(r.requiredDate)) ? String(r.requiredDate).slice(0, 10) : "", currency: r.currency ?? "INR",
        businessJustification: r.businessJustification ?? "",
      }));
      const fresh = newSupplierOn(r.customFieldAnswers);
      setCustomFieldAnswers(Object.fromEntries(Object.entries((r.customFieldAnswers ?? {}) as FieldAnswers).filter(([k]) => !k.startsWith("_"))));
      type SourceLine = { description: string; partNumber: string | null; category: string | null; commodity: string | null; itemType: "GOODS" | "SERVICES"; pricingType: "QUANTITY" | "AMOUNT"; unit: string | null; quantity: string; unitPrice: string; taxRate: string | null; supplierId: string | null; siteId: string | null; supplier: { name: string } | null; glAccount: string | null; costCenter: string | null; contractReference: string | null; notes: string | null; startDate: string | null; endDate: string | null; scope: string | null; glCoaId: string | null; glCoding: Record<string, string> | null };
      const srcLines: SourceLine[] = r.lineItems ?? [], codes = codesFrom(r, srcLines);
      setChosenCode(codes.whole);
      // Dates that have gone are left for the requester to choose again.
      const ahead = (d: string | null) => (d && !isPast(new Date(d)) ? d.slice(0, 10) : "");
      if (srcLines.length > 0) setLines(srcLines.map((li, i) => newLine({
        description: li.description, partNumber: li.partNumber ?? "", category: li.category ?? "", commodity: li.commodity ?? "",
        service: li.itemType === "SERVICES" || li.pricingType === "AMOUNT", fixed: li.pricingType === "AMOUNT", unit: li.unit ?? "", quantity: String(Number(li.quantity)), unitPrice: Number(li.unitPrice) > 0 ? String(Number(li.unitPrice)) : "",
        startDate: ahead(li.endDate) ? li.startDate?.slice(0, 10) ?? "" : ahead(li.startDate), endDate: ahead(li.endDate), scope: li.scope ?? "",
        taxRate: String(Math.round(Number(li.taxRate ?? 0) * 10000) / 100),
        supplierId: li.supplierId ?? "", supplierSearch: li.supplier?.name ?? fresh?.name ?? "", supplierEmail: li.supplierId ? "" : fresh?.email ?? "", siteId: li.siteId ?? "", find: !li.supplierId && !fresh && r.customFieldAnswers?.[FIND_SUPPLIER] === true,
        glAccount: li.glAccount ?? "", costCenter: li.costCenter ?? "", contractReference: li.contractReference ?? "", notes: li.notes ?? "",
        code: codes.own[i],
      })));
      setClonedFrom(r.requisitionNumber ?? null);
    }).catch(() => {});
  }, [cloneId, setChosenCode]);

  function setH<K extends keyof typeof header>(k: K, v: typeof header[K]) {
    setHeader(h => ({ ...h, [k]: v }));
  }

  const setLine = (idx: number, x: Partial<LineItem>) => setLines(prev => prev.map((li, i) => (i === idx ? { ...li, ...x } : li)));
  /** A new item usually comes from the same place as the last one, so it starts with that supplier and tax. */
  const addLine = (service: boolean) => { const last = lines[lines.length - 1]; setLines([...lines, newLine({ service, supplierId: last.supplierId, supplierSearch: last.supplierSearch, supplierEmail: last.supplierEmail, siteId: last.siteId, find: last.find, taxRate: last.taxRate })]); };
  const copyLine = (idx: number) => setLines([...lines.slice(0, idx + 1), newLine({ ...lines[idx] }), ...lines.slice(idx + 1)]);
  const removeLine = (idx: number) => setLines(lines.filter((_, i) => i !== idx));
  const kind = kindOf(lines.map(l => ({ itemType: l.service ? "SERVICES" : "GOODS" })));
  const nobody = lines.findIndex(l => !l.supplierId && !l.supplierSearch.trim() && !l.find);
  const itemsMissing = lines.map(lineProblem).find(Boolean) ?? (nobody < 0 ? null : `Choose a supplier${lines.length > 1 ? ` for item ${nobody + 1}` : ""}, or ask Procurement to find one`);
  const vague = lines.find(l => l.service && l.find && !l.scope.trim());

  const filteredSuppliers = useCallback((search: string) =>
    suppliers.filter(s => s.name.toLowerCase().includes(search.toLowerCase())).slice(0, 6),
  [suppliers]);

  // Totals
  const lineTotals = lines.map(li => {
    const sub = lineAmount(li);
    const tax = sub * (Number(li.taxRate) / 100);
    return { sub, tax, total: sub + tax };
  });
  const grandSubtotal = lineTotals.reduce((s, l) => s + l.sub, 0);
  const grandTax = lineTotals.reduce((s, l) => s + l.tax, 0);
  const grandTotal = grandSubtotal + grandTax;

  // Budget warning
  const budgetNum = Number(header.budget);
  const overBudget = budgetNum > 0 && grandTotal > budgetNum;

  const unanswered = dynamicFieldDefs.find(f => f.required && !customFieldAnswers[f.fieldKey]?.toString().trim());
  /** The first thing still needed before the next page, in words. */
  const aboutMissing = !header.title.trim() ? "Give the request a title" : !header.category.trim() ? "Choose a category" : codeMissing || (unanswered ? `Answer "${unanswered.name}"` : questionsMissing ? "Load the questions for this category first" : null);
  const askWhy = needsReason(grandTotal, header.currency);
  const missing = step === 0 ? aboutMissing : step === 1 ? itemsMissing ?? (vague ? `Say what "${vague.description.trim()}" includes, because suppliers quote on it` : askWhy && !header.businessJustification.trim() ? "Say what this is for" : null) : null;

  const payload = () => ({
    ...header, requiredDate: kind === "services" && lines.some(l => l.startDate || l.endDate) ? "" : header.requiredDate,
    budget: header.budget ? Number(header.budget) : undefined,
    intakeSource: "FORM", ...(draftId && { draftId }), ...sentCode(account.value),
    customFieldAnswers: Object.keys(customFieldAnswers).length > 0 ? customFieldAnswers : undefined,
    lineItems: lines.map(li => ({
      ...sentLine(li), partNumber: li.service ? "" : li.partNumber, category: li.category || header.category, commodity: li.commodity,
      taxRate: (Number(li.taxRate) || 0) / 100,
      // A name that isn't on file is a new supplier, never quietly dropped.
      findSupplier: li.find, supplierId: li.supplierId, siteId: siteOf(li)?.id, ...(!li.supplierId && li.supplierSearch.trim() && { newSupplier: { name: li.supplierSearch.trim(), email: li.supplierEmail.trim() } }),
      glAccount: li.glAccount, costCenter: li.costCenter, contractReference: li.contractReference, notes: li.notes,
      ...(li.code && (c => c && { glCoaId: c.chartOfAccountId, glCoding: c.glCoding })(sentCode(account.work(li.code)))),
    })),
  });
  const post = (url: string) => request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()) });

  async function review() {
    setStep(2); setPreview(null); setStop(null); setError(null);
    const res = await post("/api/intake/preview"), data = await res.json().catch(() => null);
    if (res.ok && data?.preview) setPreview(data.preview); else setStop(data?.error ?? "We couldn't check this just now. Go back and try again");
  }

  async function handleSubmit() {
    setLoading(true); setError(null);
    const res = await post("/api/intake/submit"), data = await res.json().catch(() => null);
    if (!res.ok || !data?.requisition) { setLoading(false); setError(data?.error ?? "Your request couldn't be submitted. Please try again"); return; }
    try { sessionStorage.removeItem(HANDOVER); } catch { /* nothing was kept */ }
    router.push(`/requisitions/${data.requisition.id}`);
  }

  const priority = PRIORITIES.find(p => p.value === header.priority)!;

  return (
    <div className="p-6 lg:p-8 max-w-4xl">
      <Link href="/intake" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6">
        <ArrowLeft className="size-3.5" /> Back
      </Link>

      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">New purchase request</h1>
          <p className="text-sm text-gray-500 mt-0.5">For goods, services or both. Add as many items as you need.</p>
        </div>
        {/* Step indicator */}
        <div className="hidden sm:flex items-center gap-1">
          {STEPS.map((s, i) => (
            <div key={s} className="flex items-center gap-1">
              <button onClick={() => i < step && setStep(i)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  i === step ? "bg-brand text-white" :
                  i < step ? "bg-emerald-50 text-emerald-700 cursor-pointer" :
                  "bg-gray-100 text-gray-400"
                }`}>
                {i < step ? <CheckCircle className="size-3" /> : <span>{i + 1}</span>}
                {s}
              </button>
              {i < STEPS.length - 1 && <div className="size-1 rounded-full bg-gray-300" />}
            </div>
          ))}
        </div>
      </div>

      {clonedFrom && (
        <div className="flex items-center gap-2 text-brand bg-brand-soft border border-brand/25 rounded-xl px-4 py-3 text-sm mb-6">
          <AlertTriangle className="size-4 shrink-0" /> Filled in from {clonedFrom}{draftId ? ". Submitting replaces that draft." : `. This makes a new request, and ${clonedFrom} stays as it was.`}
        </div>
      )}

      {/* ── STEP 0: Header ── */}
      {step === 0 && (
        <div className="space-y-5">
          <Section title="Request details">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <Field label="Request title *">
                  <input required value={header.title} onChange={e => setH("title", e.target.value)}
                    className="input" placeholder="e.g. Laptops for new engineering hires — Q3 2026" />
                </Field>
              </div>
              <Field label="Category *">
                {categories.length > 0 ? (
                  <select value={header.category} onChange={e => { setH("category", e.target.value); setCustomFieldAnswers({}); }} className="input">
                    <option value="">— Select category —</option>
                    {categories.map(c => <option key={c.code} value={c.label}>{c.label}</option>)}
                  </select>
                ) : (
                  <input value={header.category} onChange={e => { setH("category", e.target.value); setCustomFieldAnswers({}); }}
                    className="input" placeholder="IT Hardware" />
                )}
              </Field>
              <Field label="Commodity / Sub-category">
                <input value={header.commodity} onChange={e => setH("commodity", e.target.value)}
                  className="input" placeholder="Laptops & Workstations" />
              </Field>
              <Field label="Priority">
                <div className="flex gap-2">
                  {PRIORITIES.map(p => (
                    <button key={p.value} type="button" onClick={() => setH("priority", p.value)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                        header.priority === p.value
                          ? `${p.color} border-current ring-1 ring-current`
                          : "bg-white border-gray-200 text-gray-500 hover:border-gray-300"
                      }`}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Currency">
                <select value={header.currency} onChange={e => setH("currency", e.target.value)} className="input">
                  {[...new Set([header.currency, ...CURRENCIES])].map(c => <option key={c}>{c}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Description" hint="Suppliers can read this.">
              <textarea rows={3} value={header.description} onChange={e => setH("description", e.target.value)}
                className="input resize-none" placeholder="Describe what you need…" />
            </Field>
          </Section>

          {header.category && (
            <DynamicFieldsPanel
              entity="REQUISITION"
              category={header.category}
              answers={customFieldAnswers}
              onChange={setCustomFieldAnswers}
              onFieldsLoaded={f => { setDynamicFieldDefs(f ?? []); setQuestionsMissing(f === null); }}
              within={panel => <Section title="Category-specific details">{panel}</Section>}
            />
          )}

          <Section title="Organisation">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Business unit">
                <input value={header.businessUnit} onChange={e => setH("businessUnit", e.target.value)}
                  className="input" placeholder="Product & Technology" />
              </Field>
              <Field label="Department">
                {departments.length > 0 ? (
                  <select value={header.department} onChange={e => setH("department", e.target.value)} className="input">
                    <option value="">Choose one</option>
                    {header.department && !departments.some(d => d.label === header.department) && <option>{header.department}</option>}
                    {departments.map(d => <option key={d.code} value={d.label}>{d.label}</option>)}
                  </select>
                ) : (
                  <input value={header.department} onChange={e => setH("department", e.target.value)} className="input" />
                )}
              </Field>
              <Field label="Project (optional)">
                <input value={header.project} onChange={e => setH("project", e.target.value)}
                  className="input" placeholder="Project Titan" />
              </Field>
            </div>
          </Section>

          <Section title="Who pays">
            {account.broken && <CouldntLoad what="The account codes" />}
            {account.charts.length > 0 && <>
              <p className="text-sm text-gray-600">Choose the chart of accounts, then the codes this is booked to. Single items can have their own on the next page.</p>
              <CodeFields charts={account.charts} value={account.value} chosen={account.chosen} about={account.about} onChange={c => account.pick(c, label => setH("costCenter", label))} />
            </>}
            <div className="grid sm:grid-cols-2 gap-4">
              {account.asksCentre && <Field label="Cost centre (optional)">
                {costCenters.length > 0 ? (
                  <select value={header.costCenter} onChange={e => setH("costCenter", e.target.value)} className="input">
                    <option value="">Choose one</option>
                    {header.costCenter && !costCenters.some(c => c.label === header.costCenter) && <option>{header.costCenter}</option>}
                    {costCenters.map(c => <option key={c.code} value={c.label}>{c.label}</option>)}
                  </select>
                ) : (
                  <input value={header.costCenter} onChange={e => setH("costCenter", e.target.value)} className="input" />
                )}
              </Field>}
              <Field label="Approved budget (optional)">
                <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
                  <span className="px-3 text-sm text-gray-500 bg-gray-50 border-r border-gray-300 whitespace-nowrap">{header.currency}</span>
                  <input type="number" min="0" value={header.budget} onChange={e => setH("budget", e.target.value)}
                    className="flex-1 px-3 py-2 text-sm outline-none bg-white" placeholder="0.00" />
                </div>
              </Field>
            </div>
          </Section>

          <Section title="Justification">
            <Field label="Business justification" hint="Only your team can read this.">
              <textarea rows={3} value={header.businessJustification} onChange={e => setH("businessJustification", e.target.value)}
                className="input resize-none" placeholder="Why is this purchase needed? What business objective does it serve?" />
            </Field>
            <label className="flex items-start gap-2.5 cursor-pointer mt-3">
              <input type="checkbox" checked={header.policyException} onChange={e => setH("policyException", e.target.checked)}
                className="mt-0.5" />
              <div>
                <p className="text-sm font-medium text-gray-700">This request requires a policy exception</p>
                <p className="text-xs text-gray-500">Check this if the purchase falls outside standard procurement policy.</p>
              </div>
            </label>
            {header.policyException && (
              <Field label="Exception justification" className="mt-3">
                <textarea rows={2} value={header.policyExceptionNote} onChange={e => setH("policyExceptionNote", e.target.value)}
                  className="input resize-none" placeholder="Explain why this exception is needed…" />
              </Field>
            )}
          </Section>
        </div>
      )}

      {/* ── STEP 1: Items ── */}
      {step === 1 && (
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-gray-900">What do you need?</h2>
            <p className="mt-1 text-sm text-gray-600">Goods and services can be on the same request, and each can come from a different supplier.</p>
          </div>

          <ol className="space-y-4">
          {lines.map((li, idx) => (
            <li key={li.key} aria-label={`Item ${idx + 1}`} className="space-y-4 rounded-xl border border-gray-200 bg-white p-5">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-gray-900">Item {idx + 1}</h3>
                <div className="flex gap-4">
                  <button type="button" onClick={() => copyLine(idx)} aria-label={`Copy item ${idx + 1}`} className={textButton}>Copy</button>
                  {lines.length > 1 && <button type="button" onClick={() => removeLine(idx)} aria-label={`Remove item ${idx + 1}`} className={textButton}>Remove</button>}
                </div>
              </div>

              <LineFields value={li} quoted={li.find} units={units.map(u => u.label)} onChange={x => setLine(idx, x)} />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor={`supplier-${li.key}`} className="block text-sm text-gray-600">Supplier</label>
                  <div onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSupplierDropdown(s => (s.idx === idx ? { ...s, open: false } : s)); }} className="relative">
                    {li.supplierId ? (
                      <div className={`${field} flex items-center justify-between gap-3`}>
                        <span id={`supplier-${li.key}`} className="min-w-0 truncate">{li.supplierSearch}</span>
                        <button type="button" onClick={() => setLine(idx, { supplierId: "", supplierSearch: "", supplierEmail: "", siteId: "" })} aria-label={`Change supplier of item ${idx + 1}`} className={textButton}>Change</button>
                      </div>
                    ) : li.find ? (
                      <div className={`${field} flex items-center justify-between gap-3`}>
                        <span id={`supplier-${li.key}`} className="min-w-0 truncate">Procurement finds one</span>
                        <button type="button" onClick={() => setLine(idx, { find: false })} aria-label={`Choose the supplier of item ${idx + 1} myself`} className={textButton}>Choose one myself</button>
                      </div>
                    ) : <>
                      <input id={`supplier-${li.key}`} value={li.supplierSearch} autoComplete="off"
                        onChange={e => { setLine(idx, { supplierSearch: e.target.value, supplierId: "" }); setSupplierDropdown({ idx, open: true }); }}
                        onFocus={() => setSupplierDropdown({ idx, open: true })}
                        className={`${field} placeholder:text-gray-400`} placeholder="Type a name. It can be someone new" />
                      {supplierDropdown.idx === idx && supplierDropdown.open && (
                        <div onMouseDown={e => e.preventDefault()} className="absolute top-full z-10 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
                          {filteredSuppliers(li.supplierSearch).length === 0 ? (
                            <p className="px-3 py-3 text-sm text-gray-600">{li.supplierSearch.trim() ? <>&ldquo;{li.supplierSearch.trim()}&rdquo; isn&apos;t on file yet. Carry on, and we&apos;ll set them up as a new supplier.</> : "Type the supplier's name. It can be someone you haven't bought from before."}</p>
                          ) : filteredSuppliers(li.supplierSearch).map(s => (
                            <button key={s.id} type="button" onClick={() => { setLine(idx, { supplierId: s.id, supplierSearch: s.name, supplierEmail: "", siteId: "" }); setSupplierDropdown({ idx: -1, open: false }); }}
                              className="block w-full border-b border-gray-100 px-3 py-2.5 text-left text-sm text-gray-900 last:border-0 hover:bg-brand-soft">
                              {s.name}{s.preferred && <span className="block text-gray-500">Preferred</span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </>}
                  </div>
                  {!li.supplierId && !li.find && !li.supplierSearch.trim() && <button type="button" onClick={() => { setLine(idx, { find: true, supplierSearch: "", supplierEmail: "", siteId: "" }); setSupplierDropdown({ idx: -1, open: false }); }} aria-label={`Ask Procurement to find a supplier for item ${idx + 1}`} className={`mt-1.5 text-left ${textButton}`}>I don&apos;t know who. Ask Procurement to find one</button>}
                  {lines.length > 1 && li.supplierSearch.trim() && lines.some(x => x.supplierSearch.trim() !== li.supplierSearch.trim()) && <button type="button" onClick={() => setLines(lines.map(x => ({ ...x, supplierId: li.supplierId, supplierSearch: li.supplierSearch, supplierEmail: li.supplierEmail, siteId: li.siteId, find: false })))} className={`mt-1.5 text-left ${textButton}`}>Use for every item</button>}
                </div>
                {choices[li.supplierId] && <SitePick choice={choices[li.supplierId]} value={li.siteId} onChange={siteId => setLine(idx, { siteId })} deliverTo={header.deliveryLocation} />}
                {!li.supplierId && li.supplierSearch.trim() && <label className="block min-w-0 text-sm text-gray-600">New supplier&apos;s email (optional)<input type="email" value={li.supplierEmail} onChange={e => setLine(idx, { supplierEmail: e.target.value })} className={`${field} placeholder:text-gray-400`} placeholder="sales@example.com" /></label>}
                <label className="block min-w-0 text-sm text-gray-600">Tax (%, optional)<input type="number" inputMode="decimal" min="0" max="100" step="0.1" value={li.taxRate} onChange={e => setLine(idx, { taxRate: e.target.value })} className={field} /></label>
                {!li.service && <label className="block min-w-0 text-sm text-gray-600">Part number (optional)<input value={li.partNumber} maxLength={100} onChange={e => setLine(idx, { partNumber: e.target.value })} className={field} /></label>}
                <label className="block min-w-0 text-sm text-gray-600">Contract number (optional)<input value={li.contractReference} maxLength={200} onChange={e => setLine(idx, { contractReference: e.target.value })} className={field} /></label>
              </div>

              <div className="flex flex-wrap items-start justify-between gap-4">
                <ItemCode about={account.about} charts={account.charts} whole={account.value} work={account.work} chosen={li.code} onChange={code => setLine(idx, { code })} />
                <p className="ml-auto text-sm font-semibold text-gray-900">{money(lineTotals[idx]?.total ?? 0, header.currency)}</p>
              </div>
            </li>
          ))}
          </ol>
          <div className="flex flex-wrap gap-2.5">
            {[false, true].map(s => <button key={String(s)} type="button" disabled={lines.length >= 200} onClick={() => addLine(s)} className={`inline-flex items-center gap-1.5 ${secondary}`}><Plus aria-hidden="true" className="size-4" />{s ? "Add a service" : "Add goods"}</button>)}
          </div>

          <Section title={kind === "services" ? "Where the work happens" : "Delivery"}>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label={kind === "services" ? "Place (optional)" : "Deliver to"}>
                {deliveryAddresses.length > 0 ? (
                  <select value={header.deliveryLocation} onChange={e => setH("deliveryLocation", e.target.value)} className="input">
                    <option value="">Not set</option>
                    {header.deliveryLocation && !deliveryAddresses.some(d => d.label === header.deliveryLocation) && <option>{header.deliveryLocation}</option>}
                    {deliveryAddresses.map(d => <option key={d.code} value={d.label}>{d.label}</option>)}
                  </select>
                ) : (
                  <input value={header.deliveryLocation} onChange={e => setH("deliveryLocation", e.target.value)} className="input" placeholder="Address" />
                )}
              </Field>
              {(kind !== "services" || !lines.some(l => l.startDate || l.endDate)) && <Field label={kind === "both" ? "Goods needed by" : "Needed by"}>
                <input type="date" value={header.requiredDate} onChange={e => setH("requiredDate", e.target.value)} className="input" />
              </Field>}
            </div>
          </Section>

          {askWhy && (
            <Section title="What it's for">
              <Field label="Business justification" hint="Only your team can read this. At this amount, the people approving it need to know why.">
                <textarea rows={2} value={header.businessJustification} onChange={e => setH("businessJustification", e.target.value)} className="input resize-none" placeholder="Why is this needed?" />
              </Field>
            </Section>
          )}

          {/* Grand total */}
          <div className={`rounded-2xl p-5 border ${overBudget ? "border-red-200 bg-red-50" : "border-gray-200 bg-white"}`}>
            {overBudget && (
              <div className="flex items-center gap-2 text-red-600 text-sm mb-3">
                <AlertTriangle className="size-4" />
                This request exceeds the approved budget of {money(Number(header.budget), header.currency)}
              </div>
            )}
            <div className="space-y-1 text-sm">
              <div className="flex justify-between text-gray-500">
                <span>Subtotal</span>
                <span>{money(grandSubtotal, header.currency)}</span>
              </div>
              <div className="flex justify-between text-gray-500">
                <span>Tax</span>
                <span>{money(grandTax, header.currency)}</span>
              </div>
              <div className="flex justify-between font-semibold text-gray-900 pt-1 border-t border-gray-100 text-base">
                <span>Total</span>
                <span>{money(grandTotal, header.currency)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 2: Review ── */}
      {step === 2 && (
        <div className="space-y-5">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
            <p className="font-semibold text-gray-900 mb-3">Request summary</p>
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <ReviewRow label="Title" value={header.title} />
              <ReviewRow label="Category" value={header.category} />
              <ReviewRow label="Priority">
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${priority.color}`}>{priority.label}</span>
              </ReviewRow>
              <ReviewRow label="Currency" value={header.currency} />
              <ReviewRow label="Supplier" value={[...new Set(lines.map(l => l.supplierSearch.trim() || "Procurement finds one"))].join(", ")} />
              {header.businessUnit && <ReviewRow label="Business unit" value={header.businessUnit} />}
              {header.department && <ReviewRow label="Department" value={header.department} />}
              {codeText(null) && account.value.chart && <ReviewRow label="Chart of accounts" value={account.value.chart.name} />}
              {codeText(null) && <ReviewRow label="Account code"><span className="text-right font-medium text-gray-800">{codeText(null)}</span></ReviewRow>}
              {header.costCenter && account.asksCentre && <ReviewRow label="Cost centre" value={header.costCenter} />}
              {header.project && <ReviewRow label="Project" value={header.project} />}
              {payload().requiredDate && <ReviewRow label={kind === "both" ? "Goods needed by" : "Needed by"} value={day(new Date(header.requiredDate))} />}
              {header.deliveryLocation && <ReviewRow label={kind === "services" ? "Where" : "Deliver to"} value={header.deliveryLocation} />}
              {header.budget && <ReviewRow label="Approved budget" value={money(Number(header.budget), header.currency)} />}
            </div>
            {header.businessJustification && (
              <div className="mt-3 pt-3 border-t border-gray-100">
                <p className="text-xs text-gray-500 mb-1">Business justification</p>
                <p className="text-sm text-gray-700">{header.businessJustification}</p>
              </div>
            )}
            {header.policyException && (
              <div className="flex items-center gap-2 text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs mt-3">
                <AlertTriangle className="size-3.5 shrink-0" /> Policy exception requested: {header.policyExceptionNote}
              </div>
            )}
            {dynamicFieldDefs.length > 0 && (
              <div className="mt-3 pt-3 border-t border-gray-100 grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                {dynamicFieldDefs.map(f => (
                  <ReviewRow key={f.id} label={f.name} value={String(customFieldAnswers[f.fieldKey] ?? "—")} />
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-gray-100">
              <p className="font-semibold text-gray-900">{lines.length} item{lines.length > 1 ? "s" : ""}</p>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-xs text-gray-500 text-left">
                <th className="px-5 py-2.5 font-medium">Description</th>
                <th className="px-5 py-2.5 font-medium">Type</th>
                <th className="px-5 py-2.5 font-medium">How much</th>
                <th className="px-5 py-2.5 font-medium">Price each</th>
                <th className="px-5 py-2.5 font-medium text-right">Total</th>
              </tr></thead>
              <tbody>
                {lines.map((li, i) => (
                  <tr key={i} className="border-b border-gray-50 last:border-0">
                    <td className="px-5 py-2.5 text-gray-800">{li.description}{linePeriod(li) && <span className="block text-xs text-gray-500">{linePeriod(li)}</span>}{li.service && li.scope.trim() && <span className="block whitespace-pre-line text-xs text-gray-500">{li.scope.trim()}</span>}{new Set(lines.map(l => `${l.supplierSearch.trim()}|${siteOf(l)?.id}`)).size > 1 && <span className="block text-xs text-gray-500">{li.supplierSearch.trim() ? `From ${[li.supplierSearch.trim(), siteOf(li)?.name].filter(Boolean).join(", ")}` : "Procurement finds a supplier"}</span>}{li.code && <span className="block text-xs text-gray-500">{codeText(li.code)}</span>}</td>
                    <td className="px-5 py-2.5 text-gray-500 text-xs">{li.service ? "Service" : "Goods"}</td>
                    <td className="px-5 py-2.5 text-gray-500">
                      {howMuch({ quantity: li.quantity, unit: li.unit, pricingType: li.fixed ? "AMOUNT" : "QUANTITY" })}
                    </td>
                    <td className="px-5 py-2.5 text-gray-500">
                      {li.fixed && Number(li.unitPrice) > 0 ? "—" : Number(li.unitPrice) > 0 ? money(Number(li.unitPrice), header.currency) : "Not known yet"}
                    </td>
                    <td className="px-5 py-2.5 text-gray-800 text-right font-medium">
                      {money(lineTotals[i]?.total ?? 0, header.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200">
                  <td colSpan={4} className="px-5 py-3 text-right font-semibold text-gray-900">Total</td>
                  <td className="px-5 py-3 text-right font-semibold text-gray-900">
                    {money(grandTotal, header.currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {overBudget && (
            <div className="flex items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm">
              <AlertTriangle className="size-4 shrink-0" />
              This request ({money(grandTotal, header.currency)}) exceeds the approved budget of {money(Number(header.budget), header.currency)}.
            </div>
          )}
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            {stop ? <Warn as="p">{stop}</Warn> : !preview ? <p className="text-sm text-gray-500">Checking who approves this…</p> : (
              <>
                {(preview.duplicate || preview.warnings.length > 0) && (
                  <ul className="mb-4 space-y-2">
                    {preview.duplicate && <Warn>You already asked for this in the last week, in <Link href={`/requisitions/${preview.duplicate.id}`} target="_blank" className="font-medium text-brand underline underline-offset-2">{preview.duplicate.number}</Link>.</Warn>}
                    {preview.warnings.map(w => <Warn key={w}>{w}</Warn>)}
                  </ul>
                )}
                <NextSteps preview={preview} />
              </>
            )}
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}

      {/* Navigation */}
      <div className="flex items-center justify-between mt-8 pt-5 border-t border-gray-200">
        {step > 0 ? (
          <button onClick={() => setStep(s => s - 1)}
            className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-100 transition-colors">
            <ArrowLeft className="size-3.5" /> Back
          </button>
        ) : <div />}

        {missing && <p className="ml-auto mr-4 text-right text-sm text-gray-600">{missing}</p>}
        {step < STEPS.length - 1 ? (
          <button onClick={() => (step === 1 ? review() : setStep(s => s + 1))} disabled={!!missing}
            className="flex items-center gap-1.5 bg-brand text-white text-sm font-medium px-5 py-2.5 rounded-xl hover:bg-brand-hover transition-colors disabled:opacity-40">
            Continue <ArrowRight className="size-3.5" />
          </button>
        ) : (
          <button onClick={handleSubmit} disabled={loading || !preview}
            className="flex items-center gap-1.5 bg-brand text-white text-sm font-medium px-5 py-2.5 rounded-xl hover:bg-brand-hover transition-colors disabled:opacity-50">
            {loading ? "Submitting…" : "Submit for approval"}
          </button>
        )}
      </div>

      <style jsx global>{`
        .input{width:100%;border:1px solid var(--color-gray-300);border-radius:.5rem;padding:.5rem .875rem;font-size:.875rem;outline:none;background:white}
        .input:focus{border-color:var(--color-brand);box-shadow:0 0 0 1px var(--color-brand)}
      `}</style>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
      <h2 className="mb-4 text-base font-semibold text-gray-900">{title}</h2>
      {children}
    </div>
  );
}

function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-xs font-medium text-gray-600 mb-1">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

function ReviewRow({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1 border-b border-gray-50 last:border-0">
      <span className="text-gray-500 shrink-0">{label}</span>
      {children ?? <span className="font-medium text-gray-800 text-right truncate">{value || "—"}</span>}
    </div>
  );
}
