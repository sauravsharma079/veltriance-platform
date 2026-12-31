"use client";

import { day, money } from "@/lib/format";
import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Plus, Trash2, AlertTriangle, CheckCircle, Search } from "lucide-react";
import { CodeFields, codesFrom, ItemCode, sentCode, useAccountCode, type Chosen } from "@/components/AccountCode";
import { CouldntLoad } from "@/components/LoadProblem";
import { codeProblem, readCode } from "@/lib/account-codes";
import { DynamicFieldsPanel, CustomFieldDef, FieldAnswers } from "@/components/DynamicFieldsPanel";
import { mergeUnits } from "@/lib/units";
import { request } from "@/lib/request";
import { HANDOVER, NextSteps, Warn } from "@/components/IntakeAssistant";
import { isPast } from "@/lib/date-phrase";
import type { Draft } from "@/lib/intake/draft";
import { newSupplierOn } from "@/lib/intake/answers";
import type { Preview } from "@/lib/intake/preview";

type Supplier = { id: string; name: string; contactEmail: string | null; preferred: boolean };
type LookupValue = { code: string; label: string };

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AUD", "CAD", "SGD", "AED"];
const PRIORITIES = [
  { value: "LOW", label: "Low", color: "bg-gray-100 text-gray-600" },
  { value: "MEDIUM", label: "Medium", color: "bg-blue-50 text-blue-700" },
  { value: "HIGH", label: "High", color: "bg-amber-50 text-amber-700" },
  { value: "CRITICAL", label: "Critical", color: "bg-red-50 text-red-700" },
];

type LineItem = {
  description: string; partNumber: string; category: string; commodity: string;
  itemType: "GOODS" | "SERVICES"; pricingType: "QUANTITY" | "AMOUNT"; unit: string;
  quantity: string; unitPrice: string; amount: string; taxRate: string;
  supplierId: string; supplierSearch: string; supplierEmail: string; // a name without an id is someone new
  glAccount: string; costCenter: string; contractReference: string; notes: string;
  /** Only when this item is booked somewhere else than the rest. */ code: Chosen | null;
};

const EMPTY_LINE: LineItem = {
  description: "", partNumber: "", category: "", commodity: "",
  itemType: "GOODS", pricingType: "QUANTITY", unit: "",
  quantity: "1", unitPrice: "", amount: "", taxRate: "0",
  supplierId: "", supplierSearch: "", supplierEmail: "",
  glAccount: "", costCenter: "", contractReference: "", notes: "",
  code: null,
};

const STEPS = ["Header", "Line Items", "Review & Submit"];

export default function IntakeFormPage() {
  return <Suspense fallback={null}><IntakeForm /></Suspense>;
}

function IntakeForm() {
  const router = useRouter();
  const params = useSearchParams(), draftId = params.get("draft"), cloneId = params.get("clone") ?? draftId, handedOver = params.get("from") === "assistant";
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

  // Where it's booked. Filled in from the cost centre and category, and changed by hand when that's wrong.
  const account = useAccountCode({ category: header.category, costCentre: header.costCenter, currency: header.currency }), setChosenCode = account.setChosen;
  const codeMissing = codeProblem(account.charts, account.value);
  const codeText = (c: Chosen | null) => { const w = c ? account.work(c) : account.value, t = readCode(account.charts, { glCoaId: w.chart?.id, glCoding: w.codes }); return t && `${t.words} (${t.codes})`; };

  // Line items
  const [lines, setLines] = useState<LineItem[]>([{ ...EMPTY_LINE }]);

  // Reference data
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [categories, setCategories] = useState<LookupValue[]>([]);
  const [costCenters, setCostCenters] = useState<LookupValue[]>([]);
  const [deliveryAddresses, setDeliveryAddresses] = useState<LookupValue[]>([]);
  const [units, setUnits] = useState<LookupValue[]>([]);
  const [supplierDropdown, setSupplierDropdown] = useState<{ idx: number; open: boolean }>({ idx: -1, open: false });

  // What the server says will happen, and whether it would accept this at all.
  const [preview, setPreview] = useState<Preview | null>(null);
  const [stop, setStop] = useState<string | null>(null);

  useEffect(() => {
    // A copied or handed-over request brings its own values, so only an empty form takes these.
    if (!cloneId && !handedOver) request("/api/intake/start").then(r => (r.ok ? r.json() : null)).then(d => d && setHeader(h => ({ ...h, currency: d.currency ?? h.currency, department: h.department || d.department || "", businessUnit: h.businessUnit || d.businessUnit || "", costCenter: h.costCenter || d.costCenter || "" })));
    request("/api/suppliers?status=ACTIVE")
      .then(r => r.json())
      .then(d => setSuppliers(d.suppliers ?? []));
    request("/api/admin/lookups")
      .then(r => r.json())
      .then(d => {
        const all: (LookupValue & { type: string })[] = d.lookups ?? [];
        setCategories(all.filter(l => l.type === "CATEGORY"));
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
    setHeader(h => ({ ...h, title: draft.title ?? "", category: draft.category ?? "", priority: draft.priority, currency: draft.currency, costCenter: draft.costCenter ?? "", deliveryLocation: draft.deliveryLocation ?? "", requiredDate: draft.requiredDate ?? "", businessJustification: draft.reason ?? "" }));
    setCustomFieldAnswers(draft.answers);
    setChosenCode({ chartId: draft.chart || null, codes: draft.codes ?? {} });
    if (draft.lines.length) setLines(draft.lines.map(l => ({
      ...EMPTY_LINE, description: l.description, partNumber: l.sku ?? "", itemType: l.service ? "SERVICES" : "GOODS", pricingType: l.fixed ? "AMOUNT" : "QUANTITY", unit: l.unit ?? "", quantity: String(l.quantity ?? ""),
      unitPrice: l.fixed || l.unitPrice == null ? "" : String(l.unitPrice), amount: l.fixed && l.unitPrice != null ? String(l.unitPrice) : "",
      supplierId: l.supplierId ?? (s?.kind === "file" ? s.id : ""), supplierSearch: l.supplierName ?? (s && s.kind !== "find" ? s.name : ""), supplierEmail: !l.supplierId && s?.kind === "new" ? s.email ?? "" : "",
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
      type SourceLine = { description: string; partNumber: string | null; category: string | null; commodity: string | null; itemType: "GOODS" | "SERVICES"; pricingType: "QUANTITY" | "AMOUNT"; unit: string | null; quantity: string; unitPrice: string; taxRate: string | null; supplierId: string | null; supplier: { name: string } | null; glAccount: string | null; costCenter: string | null; contractReference: string | null; notes: string | null; glCoaId: string | null; glCoding: Record<string, string> | null };
      const srcLines: SourceLine[] = r.lineItems ?? [], codes = codesFrom(r, srcLines);
      setChosenCode(codes.whole);
      if (srcLines.length > 0) setLines(srcLines.map((li, i) => ({
        ...EMPTY_LINE,
        description: li.description, partNumber: li.partNumber ?? "", category: li.category ?? "", commodity: li.commodity ?? "",
        itemType: li.itemType, pricingType: li.pricingType, unit: li.unit ?? "",
        quantity: li.pricingType === "AMOUNT" ? "1" : String(li.quantity), unitPrice: li.pricingType === "AMOUNT" ? "0" : String(li.unitPrice),
        amount: li.pricingType === "AMOUNT" ? String(li.unitPrice) : "0",
        taxRate: String(Math.round(Number(li.taxRate ?? 0) * 10000) / 100),
        supplierId: li.supplierId ?? "", supplierSearch: li.supplier?.name ?? fresh?.name ?? "", supplierEmail: li.supplierId ? "" : fresh?.email ?? "",
        glAccount: li.glAccount ?? "", costCenter: li.costCenter ?? "", contractReference: li.contractReference ?? "", notes: li.notes ?? "",
        code: codes.own[i],
      })));
      setClonedFrom(r.requisitionNumber ?? null);
    }).catch(() => {});
  }, [cloneId, setChosenCode]);

  function setH<K extends keyof typeof header>(k: K, v: typeof header[K]) {
    setHeader(h => ({ ...h, [k]: v }));
  }

  function setLine(idx: number, key: keyof LineItem, value: string) {
    setLines(prev => prev.map((li, i) => i === idx ? { ...li, [key]: value } : li));
  }

  function addLine() { setLines(prev => [...prev, { ...EMPTY_LINE }]); }
  function removeLine(idx: number) { setLines(prev => prev.filter((_, i) => i !== idx)); }

  const filteredSuppliers = useCallback((search: string) =>
    suppliers.filter(s => s.name.toLowerCase().includes(search.toLowerCase())).slice(0, 6),
  [suppliers]);

  // Totals
  const lineTotals = lines.map(li => {
    const sub = li.pricingType === "AMOUNT" ? Number(li.amount) : Number(li.quantity) * Number(li.unitPrice);
    const tax = sub * (Number(li.taxRate) / 100);
    return { sub, tax, total: sub + tax };
  });
  const grandSubtotal = lineTotals.reduce((s, l) => s + l.sub, 0);
  const grandTax = lineTotals.reduce((s, l) => s + l.tax, 0);
  const grandTotal = grandSubtotal + grandTax;

  // Budget warning
  const budgetNum = Number(header.budget);
  const overBudget = budgetNum > 0 && grandTotal > budgetNum;

  function canProceed() {
    if (step === 0) {
      if (!header.title.trim() || !header.category.trim() || questionsMissing || codeMissing) return false;
      return dynamicFieldDefs.filter(f => f.required).every(f => {
        const v = customFieldAnswers[f.fieldKey];
        return v !== undefined && v !== "";
      });
    }
    if (step === 1) return lines.every(li => li.description.trim() && (li.pricingType === "AMOUNT" ? Number(li.amount) > 0 : Number(li.quantity) > 0));
    return true;
  }

  const payload = () => ({
    ...header,
    budget: header.budget ? Number(header.budget) : undefined,
    intakeSource: "FORM", ...(draftId && { draftId }), ...sentCode(account.value),
    customFieldAnswers: Object.keys(customFieldAnswers).length > 0 ? customFieldAnswers : undefined,
    lineItems: lines.map(li => ({
      description: li.description, partNumber: li.partNumber, category: li.category || header.category, commodity: li.commodity,
      itemType: li.itemType, pricingType: li.pricingType, unit: li.unit,
      quantity: li.pricingType === "AMOUNT" ? 1 : Number(li.quantity),
      unitPrice: Number(li.pricingType === "AMOUNT" ? li.amount : li.unitPrice) || 0,
      taxRate: (Number(li.taxRate) || 0) / 100,
      // Leaving the supplier empty is fine. A name that isn't on file is a new supplier, never quietly dropped.
      supplierId: li.supplierId, ...(!li.supplierId && li.supplierSearch.trim() && { newSupplier: { name: li.supplierSearch.trim(), email: li.supplierEmail.trim() } }),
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
    router.push(`/dashboard/requisitions/${data.requisition.id}`);
  }

  const priority = PRIORITIES.find(p => p.value === header.priority)!;

  return (
    <div className="p-6 lg:p-8 max-w-4xl">
      <Link href="/dashboard/intake" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6">
        <ArrowLeft className="size-3.5" /> Back
      </Link>

      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-xl font-bold text-gray-900">New Purchase Request</h1>
          <p className="text-sm text-gray-500 mt-0.5">Fill in the details below to submit for approval.</p>
        </div>
        {/* Step indicator */}
        <div className="hidden sm:flex items-center gap-1">
          {STEPS.map((s, i) => (
            <div key={s} className="flex items-center gap-1">
              <button onClick={() => i < step && setStep(i)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  i === step ? "bg-brand text-white" :
                  i < step ? "bg-green-50 text-green-700 cursor-pointer" :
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
        <div className="flex items-center gap-2 text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm mb-6">
          <AlertTriangle className="size-4 shrink-0" /> Filled in from {clonedFrom}{draftId ? ". Submitting replaces that draft." : `. This makes a new request, and ${clonedFrom} stays as it was.`}
        </div>
      )}

      {/* ── STEP 0: Header ── */}
      {step === 0 && (
        <div className="space-y-5">
          <Section title="Request Details">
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
            <Section title="Category-specific details">
              <DynamicFieldsPanel
                entity="REQUISITION"
                category={header.category}
                answers={customFieldAnswers}
                onChange={setCustomFieldAnswers}
                onFieldsLoaded={f => { setDynamicFieldDefs(f ?? []); setQuestionsMissing(f === null); }}
              />
            </Section>
          )}

          <Section title="Organisation">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Business unit">
                <input value={header.businessUnit} onChange={e => setH("businessUnit", e.target.value)}
                  className="input" placeholder="Product & Technology" />
              </Field>
              <Field label="Department">
                <input value={header.department} onChange={e => setH("department", e.target.value)}
                  className="input" placeholder="Engineering" />
              </Field>
              <Field label="Project (optional)">
                <input value={header.project} onChange={e => setH("project", e.target.value)}
                  className="input" placeholder="Project Titan" />
              </Field>
            </div>
          </Section>

          <Section title="Delivery & Timing">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Delivery location">
                {deliveryAddresses.length > 0 ? (
                  <select value={header.deliveryLocation} onChange={e => setH("deliveryLocation", e.target.value)} className="input">
                    <option value="">— Select delivery address —</option>
                    {header.deliveryLocation && !deliveryAddresses.some(d => d.label === header.deliveryLocation) && <option>{header.deliveryLocation}</option>}
                    {deliveryAddresses.map(d => <option key={d.code} value={d.label}>{d.label}</option>)}
                  </select>
                ) : (
                  <input value={header.deliveryLocation} onChange={e => setH("deliveryLocation", e.target.value)} className="input" placeholder="Address" />
                )}
              </Field>
              <Field label="Cost center">
                {costCenters.length > 0 ? (
                  <select value={header.costCenter} onChange={e => { setH("costCenter", e.target.value); account.followCentre(); }} className="input">
                    <option value="">— Select cost center —</option>
                    {header.costCenter && !costCenters.some(c => c.label === header.costCenter) && <option>{header.costCenter}</option>}
                    {costCenters.map(c => <option key={c.code} value={c.label}>{c.label}</option>)}
                  </select>
                ) : (
                  <input value={header.costCenter} onChange={e => setH("costCenter", e.target.value)} className="input" />
                )}
              </Field>
              <Field label="Required by date">
                <input type="date" value={header.requiredDate} onChange={e => setH("requiredDate", e.target.value)} className="input" />
              </Field>
              <Field label="Approved budget (optional)">
                <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
                  <span className="px-3 text-sm text-gray-500 bg-gray-50 border-r border-gray-300 whitespace-nowrap">{header.currency}</span>
                  <input type="number" min="0" value={header.budget} onChange={e => setH("budget", e.target.value)}
                    className="flex-1 px-3 py-2 text-sm outline-none bg-white" placeholder="0.00" />
                </div>
              </Field>
            </div>
          </Section>

          {(account.charts.length > 0 || account.broken) && (
            <Section title="Account code">
              {account.broken ? <CouldntLoad what="The account codes" /> : <>
                <p className="text-sm text-gray-600">Where this is booked in your accounts. It follows the cost centre and category, and you can change it. Single items can have their own on the next page.</p>
                <CodeFields charts={account.charts} value={account.value} chosen={account.chosen} onChange={c => account.pick(c, label => setH("costCenter", label))} />
              </>}
            </Section>
          )}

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

      {/* ── STEP 1: Line Items ── */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-gray-900">Line items</p>
              <p className="text-sm text-gray-500">Add every item or service you need. Each line can have its own supplier.</p>
            </div>
            <button onClick={addLine}
              className="flex items-center gap-1.5 bg-brand text-white text-sm font-medium px-4 py-2 rounded-xl hover:bg-brand-hover transition-colors shrink-0">
              <Plus className="size-3.5" /> Add another line
              {lines.length > 1 && <span className="bg-white/20 text-white text-xs px-1.5 rounded-full">{lines.length}</span>}
            </button>
          </div>

          {lines.map((li, idx) => (
            <div key={idx} className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Line {idx + 1}</p>
                {lines.length > 1 && (
                  <button onClick={() => removeLine(idx)} className="text-gray-400 hover:text-red-500 transition-colors">
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <Field label="Description *">
                    <input required value={li.description} onChange={e => setLine(idx, "description", e.target.value)}
                      className="input" placeholder="MacBook Pro 14-inch M4, 16GB RAM, 512GB SSD" />
                  </Field>
                </div>
                <Field label="Part / SKU number">
                  <input value={li.partNumber} onChange={e => setLine(idx, "partNumber", e.target.value)}
                    className="input" placeholder="APPLE-MBP14-M4" />
                </Field>
                <Field label="Category">
                  <input value={li.category} onChange={e => setLine(idx, "category", e.target.value)}
                    className="input" placeholder={header.category || "IT Hardware"} />
                </Field>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <Field label="Goods or service?">
                  <div className="flex gap-2">
                    {(["GOODS", "SERVICES"] as const).map(t => (
                      <button key={t} type="button" onClick={() => setLine(idx, "itemType", t)}
                        className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-all ${
                          li.itemType === t ? "bg-brand/10 text-brand border-brand" : "bg-white border-gray-200 text-gray-500 hover:border-gray-300"
                        }`}>
                        {t === "GOODS" ? "Goods" : "Service"}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Unit of measure">
                  <select value={li.unit} onChange={e => setLine(idx, "unit", e.target.value)} className="input">
                    <option value="">— Select unit —</option>
                    {units.map(u => <option key={u.code} value={u.label}>{u.label}</option>)}
                  </select>
                </Field>
                {li.itemType === "SERVICES" && (
                  <Field label="Priced by">
                    <div className="flex gap-2">
                      {([["QUANTITY", "Quantity"], ["AMOUNT", "Fixed amount"]] as const).map(([t, label]) => (
                        <button key={t} type="button" onClick={() => setLine(idx, "pricingType", t)}
                          className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-all ${
                            li.pricingType === t ? "bg-brand/10 text-brand border-brand" : "bg-white border-gray-200 text-gray-500 hover:border-gray-300"
                          }`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </Field>
                )}
              </div>

              {li.pricingType === "AMOUNT" ? (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Total amount *">
                    <input required type="number" min="0.01" step="0.01" value={li.amount}
                      onChange={e => setLine(idx, "amount", e.target.value)} className="input" placeholder="e.g. 50000 for a fixed-fee project" />
                  </Field>
                  <Field label="Tax rate (%)">
                    <input type="number" min="0" max="100" step="0.1" value={li.taxRate}
                      onChange={e => setLine(idx, "taxRate", e.target.value)} className="input" placeholder="0" />
                  </Field>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Quantity *">
                    <input required type="number" min="0.01" step="0.01" value={li.quantity}
                      onChange={e => setLine(idx, "quantity", e.target.value)} className="input" />
                  </Field>
                  <Field label="Unit price (leave empty if you don't know)">
                    <input type="number" min="0" step="0.01" value={li.unitPrice}
                      onChange={e => setLine(idx, "unitPrice", e.target.value)} className="input" />
                  </Field>
                  <Field label="Tax rate (%)">
                    <input type="number" min="0" max="100" step="0.1" value={li.taxRate}
                      onChange={e => setLine(idx, "taxRate", e.target.value)} className="input" placeholder="0" />
                  </Field>
                </div>
              )}

              {/* Inline supplier search — optional: leave blank to go out for quotes or let Procurement assign one */}
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Supplier <span className="text-gray-400 font-normal">(optional — leave blank if you&apos;re not sure)</span>
                </label>
                <div className="relative">
                  {li.supplierId ? (
                    /* Selected state — shows name with clear button */
                    <div className="flex items-center justify-between border-2 border-green-400 bg-green-50 rounded-lg px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="size-5 rounded-full bg-green-500 flex items-center justify-center shrink-0">
                          <svg className="size-3 text-white" viewBox="0 0 12 12" fill="currentColor"><path d="M10 3L5 8.5 2 5.5"/><path d="M10 3L5 8.5 2 5.5" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round"/></svg>
                        </div>
                        <span className="text-sm font-medium text-gray-900">{li.supplierSearch}</span>
                      </div>
                      <button type="button" onClick={() => { setLine(idx, "supplierId", ""); setLine(idx, "supplierSearch", ""); }}
                        className="text-xs text-gray-400 hover:text-red-500 transition-colors">
                        Change
                      </button>
                    </div>
                  ) : (
                    /* Search state */
                    <>
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-brand" />
                      <input
                        value={li.supplierSearch}
                        onChange={e => { setLine(idx, "supplierSearch", e.target.value); setLine(idx, "supplierId", ""); }}
                        onFocus={() => setSupplierDropdown({ idx, open: true })}
                        onBlur={() => setTimeout(() => setSupplierDropdown(s => ({ ...s, open: false })), 150)}
                        className="w-full border-2 border-brand/30 focus:border-brand rounded-lg pl-9 pr-3.5 py-2.5 text-sm outline-none transition-colors placeholder:text-gray-400 bg-white"
                        placeholder="Type a name. It can be someone new" />
                      {supplierDropdown.idx === idx && supplierDropdown.open && (
                        <div className="absolute top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg z-10 overflow-hidden">
                          {filteredSuppliers(li.supplierSearch).length === 0 ? (
                            <p className="px-3 py-3 text-sm text-gray-600">{li.supplierSearch.trim() ? <>&ldquo;{li.supplierSearch.trim()}&rdquo; isn&apos;t on file yet. Carry on, and we&apos;ll set them up as a new supplier.</> : "Type the supplier's name. It can be someone you haven't bought from before."}</p>
                          ) : (
                            filteredSuppliers(li.supplierSearch).map(s => (
                              <button key={s.id} type="button"
                                onClick={() => { setLine(idx, "supplierId", s.id); setLine(idx, "supplierSearch", s.name); setSupplierDropdown({ idx: -1, open: false }); }}
                                className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-brand/5 text-left transition-colors border-b border-gray-50 last:border-0">
                                <div className="size-7 rounded-lg bg-brand/10 flex items-center justify-center text-brand font-bold text-xs shrink-0">
                                  {s.name[0].toUpperCase()}
                                </div>
                                <div>
                                  <p className="text-sm font-medium text-gray-900">{s.name}</p>
                                  {s.preferred && <span className="text-[11px] text-moss font-medium">★ Preferred supplier</span>}
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!li.supplierId && li.supplierSearch.trim() && (
                <Field label={`New supplier: ${li.supplierSearch.trim()}. Their email address, if you have it`}>
                  <input type="email" value={li.supplierEmail} onChange={e => setLine(idx, "supplierEmail", e.target.value)} className="input" placeholder="sales@example.com" />
                </Field>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Contract ref">
                  <input value={li.contractReference} onChange={e => setLine(idx, "contractReference", e.target.value)}
                    className="input" placeholder="CTR-2026-001" />
                </Field>
              </div>

              <ItemCode charts={account.charts} whole={account.value} work={account.work} chosen={li.code} onChange={code => setLines(prev => prev.map((l, i) => (i === idx ? { ...l, code } : l)))} />

              <div className="flex justify-end pt-1 text-sm">
                <span className="text-gray-400 mr-2">Line total:</span>
                <span className="font-semibold text-gray-800">
                  {money(lineTotals[idx]?.total ?? 0, header.currency)}
                </span>
              </div>
            </div>
          ))}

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
              <div className="flex justify-between font-bold text-gray-900 pt-1 border-t border-gray-100 text-base">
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
              {lines.some(l => l.supplierSearch) && <ReviewRow label="Supplier" value={[...new Set(lines.map(l => l.supplierSearch.trim()).filter(Boolean))].join(", ")} />}
              {header.businessUnit && <ReviewRow label="Business unit" value={header.businessUnit} />}
              {header.department && <ReviewRow label="Department" value={header.department} />}
              {header.costCenter && <ReviewRow label="Cost center" value={header.costCenter} />}
              {codeText(null) && <ReviewRow label="Account code"><span className="text-right font-medium text-gray-800">{codeText(null)}</span></ReviewRow>}
              {header.project && <ReviewRow label="Project" value={header.project} />}
              {header.requiredDate && <ReviewRow label="Required by" value={day(new Date(header.requiredDate))} />}
              {header.deliveryLocation && <ReviewRow label="Delivery" value={header.deliveryLocation} />}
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

          <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-gray-100">
              <p className="font-semibold text-gray-900">{lines.length} line item{lines.length > 1 ? "s" : ""}</p>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-xs text-gray-500 text-left">
                <th className="px-5 py-2.5 font-medium">Description</th>
                <th className="px-5 py-2.5 font-medium">Type</th>
                <th className="px-5 py-2.5 font-medium">Qty / Unit</th>
                <th className="px-5 py-2.5 font-medium">Unit price</th>
                <th className="px-5 py-2.5 font-medium text-right">Total</th>
              </tr></thead>
              <tbody>
                {lines.map((li, i) => (
                  <tr key={i} className="border-b border-gray-50 last:border-0">
                    <td className="px-5 py-2.5 text-gray-800">{li.description}{li.code && <span className="block text-xs text-gray-500">{codeText(li.code)}</span>}</td>
                    <td className="px-5 py-2.5 text-gray-500 text-xs">{li.itemType === "SERVICES" ? "Service" : "Goods"}</td>
                    <td className="px-5 py-2.5 text-gray-500">
                      {li.pricingType === "AMOUNT" ? "Fixed amount" : `${li.quantity}${li.unit ? ` ${li.unit}` : ""}`}
                    </td>
                    <td className="px-5 py-2.5 text-gray-500">
                      {li.pricingType === "AMOUNT" ? "—" : Number(li.unitPrice) > 0 ? money(Number(li.unitPrice), header.currency) : "Not known yet"}
                    </td>
                    <td className="px-5 py-2.5 text-gray-800 text-right font-medium">
                      {money(lineTotals[i]?.total ?? 0, header.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200">
                  <td colSpan={4} className="px-5 py-3 text-right font-bold text-gray-900">Grand Total</td>
                  <td className="px-5 py-3 text-right font-bold text-gray-900">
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
                    {preview.duplicate && <Warn>You already asked for this in the last week, in <Link href={`/dashboard/requisitions/${preview.duplicate.id}`} target="_blank" className="font-medium text-brand underline underline-offset-2">{preview.duplicate.number}</Link>.</Warn>}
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

        {step === 0 && codeMissing && header.title.trim() && header.category.trim() && <p className="ml-auto mr-4 text-sm text-gray-600">{codeMissing}</p>}
        {step < STEPS.length - 1 ? (
          <button onClick={() => (step === 1 ? review() : setStep(s => s + 1))} disabled={!canProceed()}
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
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-4">{title}</p>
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
