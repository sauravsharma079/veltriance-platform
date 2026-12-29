"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, X, Send, Loader2, CheckCircle2, AlertCircle, AlertTriangle, ChevronRight } from "lucide-react";
import type { ExtractedRequirement } from "@/lib/ai/nlu";
import type { IntakeDecision, CatalogMatch } from "@/lib/ai/intake-decision";
import { GlCodingPanel } from "@/components/GlCodingPanel";
import { isRecognizedDatePhrase } from "@/lib/date-phrase";
import { STANDARD_UNITS, mergeUnits } from "@/lib/units";
import { request } from "@/lib/request";

type Msg = { role: "agent" | "user" | "success" | "error" | "loading"; text: string; options?: string[] };

type Step = "WELCOME" | "CATEGORY_PICK" | "ITEM_TYPE_PICK" | "PRICING_TYPE_PICK" | "ITEM_PICK" | "SUPPLIER_PICK" | "DECISION_CONFIRM" | "REVIEW" | "GAP_FILL" | "COA_PICK" | "CONFIRM";

type SupplierMatch = IntakeDecision["supplierMatches"][number];

type GapField = "quantity" | "unitPrice" | "unit" | "amount" | "chartOfAccount" | "costCenter" | "deliveryLocation" | "requiredDate" | "businessJustification";
const GAP_QUESTIONS: Record<GapField, string> = {
  quantity: "How many do you need?",
  unitPrice: "Do you know the expected **unit price**? (type 'skip' if not yet known — pricing can be finalized on the PO)",
  unit: "Which **unit of measure** is this billed/measured in?",
  amount: "What's the **total fixed amount** for this service?",
  chartOfAccount: "Which chart of accounts / GL coding should this be charged to?",
  costCenter: "Which **cost center** should this be charged to?",
  deliveryLocation: "Where should this be delivered?",
  requiredDate: "When do you need this by? (e.g. 'next month', 'ASAP', a date)",
  businessJustification: "One line on why this is needed? (type 'skip' to skip)",
};

type LookupOption = { code: string; label: string };

type Draft = {
  title: string; category: string | null; quantity: number | null; unitPrice: number | null;
  deliveryLocation: string | null; requiredDate: string | null; priority: string;
  businessJustification: string | null; supplierId?: string; supplierName?: string;
  costCenter: string | null; chartOfAccountId: string; glCoding: Record<string, string>; currency: string;
  itemType: "GOODS" | "SERVICES"; pricingType: "QUANTITY" | "AMOUNT"; unit: string | null; amount: number | null;
};

// Which required field a "not configured yet" popup refers to, and what to do once dismissed.
type MissingConfig = { label: string; lookupType: string; queue: GapField[]; draft: Draft };

// Carries the category-resolved decision across the Goods/Service + pricing-type
// questions, which happen before we decide whether to present it as-is.
type PendingPresent = { draft: Draft; dec: IntakeDecision; confidenceNote: string };

function bold(text: string) {
  return String(text ?? "").split("\n").map((line, i) => {
    const parts = line.split(/\*\*([^*]+)\*\*/g);
    return <p key={i} className={i > 0 ? "mt-0.5" : ""}>{parts.map((p, j) => j % 2 === 1 ? <strong key={j}>{p}</strong> : <span key={j}>{p}</span>)}</p>;
  });
}

const WELCOME_MSG: Msg = {
  role: "agent",
  text: "👋 Hi, I'm **Aria**. Tell me what you need in plain English — I'll figure out the category, check our catalog and supplier directory, and get it ready for approval.\n\nFor example: *\"I need 500 laptops delivered to Singapore before next month\"*",
};

export function IntakeAgent({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("WELCOME");
  const [messages, setMessages] = useState<Msg[]>([WELCOME_MSG]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [decision, setDecision] = useState<IntakeDecision | null>(null);
  const [confidence, setConfidence] = useState<"llm" | "heuristic" | null>(null);
  const [gapQueue, setGapQueue] = useState<GapField[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [catalogCandidates, setCatalogCandidates] = useState<CatalogMatch[]>([]);
  const [supplierCandidates, setSupplierCandidates] = useState<SupplierMatch[]>([]);
  const [costCenters, setCostCenters] = useState<LookupOption[]>([]);
  const [deliveryAddresses, setDeliveryAddresses] = useState<LookupOption[]>([]);
  const [units, setUnits] = useState<LookupOption[]>(STANDARD_UNITS);
  const [listsFailed, setListsFailed] = useState(false);
  const [missingConfig, setMissingConfig] = useState<MissingConfig | null>(null);
  const [pendingPresent, setPendingPresent] = useState<PendingPresent | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [messages, open]);

  // Loaded once per open — these are org-configured lists (Admin → Lookups), the
  // same source of truth GlCodingPanel already uses for GL coding.
  useEffect(() => {
    if (!open) return;
    setListsFailed(false);
    const list = (type: string) => request(`/api/admin/lookups?type=${type}`).then(r => { if (!r.ok) setListsFailed(true); return r.json(); });
    list("COST_CENTER")
      .then(d => setCostCenters((d.lookups ?? []).map((l: { code: string; label: string }) => ({ code: l.code, label: l.label }))));
    list("DELIVERY_ADDRESS")
      .then(d => setDeliveryAddresses((d.lookups ?? []).map((l: { code: string; label: string }) => ({ code: l.code, label: l.label }))));
    list("UNIT_OF_MEASURE")
      .then(d => setUnits(mergeUnits((d.lookups ?? []).map((l: { code: string; label: string }) => ({ code: l.code, label: l.label })))));
  }, [open]);

  const push = useCallback((...msgs: Msg[]) => setMessages(p => [...p, ...msgs]), []);

  async function api<T = Record<string, unknown>>(url: string, method = "GET", body?: unknown): Promise<{ ok: boolean; data: T }> {
    const res = await request(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    return { ok: res.ok, data };
  }

  function computeGaps(d: Draft): GapField[] {
    const gaps: GapField[] = [];
    if (d.itemType === "SERVICES" && d.pricingType === "AMOUNT") {
      if (!d.amount) gaps.push("amount");
    } else {
      if (!d.quantity) gaps.push("quantity");
      if (!d.unitPrice && !d.supplierId) gaps.push("unitPrice");
    }
    if (!d.unit) gaps.push("unit");
    // Coding/delivery are always asked explicitly (not inferred from free text) —
    // they should come from real org configuration, not a guess.
    gaps.push("chartOfAccount", "costCenter", "deliveryLocation");
    if (!d.requiredDate) gaps.push("requiredDate");
    if (!d.businessJustification) gaps.push("businessJustification");
    return gaps;
  }

  function pickFromList(text: string, list: LookupOption[]): LookupOption | null {
    const bulletMatch = text.match(/^(\d+)\.\s/);
    const pureNumber = /^\d+$/.test(text.trim());
    const idx = bulletMatch ? parseInt(bulletMatch[1]) : pureNumber ? parseInt(text.trim()) : NaN;
    if (idx >= 1 && idx <= list.length) return list[idx - 1];
    return list.find(l => l.label.toLowerCase() === text.trim().toLowerCase()) ?? null;
  }

  // currentDraft is threaded through explicitly rather than read from `draft` state,
  // since this is often called synchronously right after setDraft() — state updates
  // are async, so reading `draft` here could see the pre-update value.
  function askNextGap(queue: GapField[], currentDraft: Draft) {
    if (queue.length === 0) { showConfirmWith(currentDraft); return; }
    const field = queue[0];

    if (field === "chartOfAccount") {
      push({ role: "agent", text: `**${GAP_QUESTIONS.chartOfAccount}**` });
      setStep("COA_PICK");
      return;
    }

    if (field === "deliveryLocation" || field === "costCenter" || field === "unit") {
      const list = field === "deliveryLocation" ? deliveryAddresses : field === "costCenter" ? costCenters : units;
      // A list that couldn't be loaded isn't an empty one: ask the question anyway, and the answer can be typed.
      if (list.length === 0 && !listsFailed) {
        // unit never actually hits this — `units` always has the standard list as a
        // fallback — but kept generic/defensive to match costCenter/deliveryLocation.
        setMissingConfig({
          label: field === "deliveryLocation" ? "Delivery Address" : field === "costCenter" ? "Cost Center" : "Unit of Measure",
          lookupType: field === "deliveryLocation" ? "DELIVERY_ADDRESS" : field === "costCenter" ? "COST_CENTER" : "UNIT_OF_MEASURE",
          queue, draft: currentDraft,
        });
        return;
      }
      push({ role: "agent", text: `**${GAP_QUESTIONS[field]}**`, options: list.map((l, i) => `${i + 1}. ${l.label}`) });
      setStep("GAP_FILL");
      return;
    }

    push({ role: "agent", text: `**${GAP_QUESTIONS[field]}**` });
    setStep("GAP_FILL");
  }

  function dismissMissingConfig() {
    if (!missingConfig) return;
    const { queue, draft: d } = missingConfig;
    setMissingConfig(null);
    askNextGap(queue.slice(1), d);
  }

  function confirmCoaStep() {
    if (!draft) return;
    push({ role: "user", text: draft.chartOfAccountId ? "Confirmed GL coding" : "No GL coding — skip" });
    const rest = gapQueue.slice(1);
    setGapQueue(rest);
    askNextGap(rest, draft);
  }

  function askItemType(baseDraft: Draft, dec: IntakeDecision, confidenceNote: string) {
    setPendingPresent({ draft: baseDraft, dec, confidenceNote });
    setDraft(baseDraft);
    push({
      role: "agent",
      text: `**Category:** ${baseDraft.category}${confidenceNote}\n\nIs this for **goods** or a **service**?`,
      options: ["📦 Goods", "🛠️ Service"],
    });
    setStep("ITEM_TYPE_PICK");
  }

  function handleItemTypePick(text: string) {
    const isService = /service/i.test(text);
    push({ role: "user", text: isService ? "Service" : "Goods" });
    if (!pendingPresent) return;
    const updatedDraft: Draft = { ...pendingPresent.draft, itemType: isService ? "SERVICES" : "GOODS" };
    setDraft(updatedDraft);

    if (!isService) {
      // Goods are always quantity-based — no need for a second question.
      const pending = pendingPresent;
      setPendingPresent(null);
      presentDecision(updatedDraft, pending.dec, pending.confidenceNote);
      return;
    }

    setPendingPresent({ ...pendingPresent, draft: updatedDraft });
    push({
      role: "agent",
      text: "**How would you like this priced?**",
      options: ["🔢 By quantity (e.g. hourly rate × hours)", "💰 Fixed total amount"],
    });
    setStep("PRICING_TYPE_PICK");
  }

  function handlePricingTypePick(text: string) {
    const isAmount = /amount|fixed/i.test(text);
    push({ role: "user", text: isAmount ? "Fixed total amount" : "By quantity" });
    if (!pendingPresent) return;
    const updatedDraft: Draft = { ...pendingPresent.draft, pricingType: isAmount ? "AMOUNT" : "QUANTITY" };
    setDraft(updatedDraft);

    // A fixed-fee service isn't something to "buy from the catalog" — drop any
    // catalog-item match so this falls through to the supplier-routing/sourcing
    // path instead of proposing a specific hosted item to purchase.
    const dec = isAmount ? { ...pendingPresent.dec, catalogMatches: [] } : pendingPresent.dec;
    const pending = pendingPresent;
    setPendingPresent(null);
    presentDecision(updatedDraft, dec, pending.confidenceNote);
  }

  function presentDecision(baseDraft: Draft, dec: IntakeDecision, confidenceNote: string) {
    setDecision(dec);
    setDraft(baseDraft);

    if (dec.catalogMatches.length > 1) {
      // Multiple items plausibly match what was typed — let the requester choose
      // rather than us silently picking one.
      setCatalogCandidates(dec.catalogMatches);
      push({
        role: "agent",
        text: `**Category:** ${baseDraft.category}${confidenceNote}\n\nI found ${dec.catalogMatches.length} matching items in your catalog. Which one do you need?`,
        options: [
          ...dec.catalogMatches.map((m, i) => `${i + 1}. ${m.itemName} — ${m.currency} ${m.unitPrice}`),
          `${dec.catalogMatches.length + 1}. None of these — source externally`,
        ],
      });
      setStep("ITEM_PICK");
      return;
    }

    applyDecisionMatch(baseDraft, dec, dec.catalogMatches[0] ?? null, confidenceNote);
  }

  function applyDecisionMatch(baseDraft: Draft, dec: IntakeDecision, match: CatalogMatch | null, confidenceNote: string) {
    setDecision(dec);

    if (!match && dec.supplierMatches.length > 0) {
      // Not a hosted catalog item — let the requester pick which supplier to route
      // to, or explicitly ask for external sourcing, rather than silently defaulting
      // to whichever supplier happens to rank first.
      setDraft(baseDraft);
      setSupplierCandidates(dec.supplierMatches);
      push({
        role: "agent",
        text: `**Category:** ${baseDraft.category}${confidenceNote}\n\n⚠️ **Not in our hosted catalog** — this isn't set up for direct purchase. I found ${dec.supplierMatches.length} supplier(s) in this category. Pick one to route this to, or have it sourced from the market.`,
        options: [
          ...dec.supplierMatches.map((s, i) => `${i + 1}. ${s.name}`),
          `${dec.supplierMatches.length + 1}. Source this from the market instead`,
        ],
      });
      setStep("SUPPLIER_PICK");
      return;
    }

    finishDecision(baseDraft, match, null, confidenceNote);
  }

  function finishDecision(baseDraft: Draft, match: CatalogMatch | null, chosenSupplier: SupplierMatch | null, confidenceNote: string) {
    const needsSourcing = !match && !chosenSupplier;
    const newDraft: Draft = {
      ...baseDraft,
      unitPrice: match?.unitPrice ?? baseDraft.unitPrice,
      supplierId: match ? undefined : chosenSupplier?.id,
      supplierName: match?.supplierName ?? chosenSupplier?.name,
      currency: match?.currency ?? baseDraft.currency,
    };
    setDraft(newDraft);

    const lines: string[] = [`**Category:** ${newDraft.category}${confidenceNote}`];
    if (match) {
      lines.push(`\n\n✅ **Found in your catalog:** ${match.itemName} (${match.sku}) — ${match.currency} ${match.unitPrice} from ${match.supplierName ?? "an existing supplier"}. I can buy this directly, no sourcing needed.`);
    } else if (chosenSupplier) {
      lines.push(`\n\n✅ Routing this to **${chosenSupplier.name}**. This isn't a hosted catalog item, so procurement will need to get pricing from them before it can be ordered.`);
    } else {
      lines.push(`\n\n⚠️ **Not in our hosted catalog, and no supplier selected.** I'll submit the requisition, but procurement will need to source this from the market before it can be ordered.`);
    }

    setStep("REVIEW");
    if (needsSourcing) {
      push({ role: "agent", text: lines.join(""), options: ["🏢 Onboard a supplier now", "➡️ Continue anyway"] });
      return;
    }

    // Require an explicit confirmation before moving on to the gap-filling
    // questions, rather than silently chaining straight to "where should this
    // be delivered" the moment a match is found.
    push({ role: "agent", text: lines.join(""), options: match ? ["✅ Yes, use this item", "🔍 Not the right item"] : ["✅ Continue"] });
    setStep("DECISION_CONFIRM");
  }

  async function handleSupplierPick(text: string) {
    const bulletMatch = text.match(/^(\d+)\.\s/);
    const pureNumber = /^\d+$/.test(text.trim());
    const idx = bulletMatch ? parseInt(bulletMatch[1]) : pureNumber ? parseInt(text.trim()) : NaN;
    const maxIdx = supplierCandidates.length + 1;
    if (!idx || idx < 1 || idx > maxIdx) {
      push({
        role: "agent", text: `Please pick 1–${maxIdx} from the list above.`,
        options: [...supplierCandidates.map((s, i) => `${i + 1}. ${s.name}`), `${maxIdx}. Source this from the market instead`],
      });
      return;
    }
    const chosen = idx <= supplierCandidates.length ? supplierCandidates[idx - 1] : null;
    push({ role: "user", text: chosen ? chosen.name : "Source this from the market instead" });
    if (!draft) return;
    finishDecision(draft, null, chosen, "");
  }

  function confirmAndAskGaps() {
    if (!draft) return;
    const gaps = computeGaps(draft);
    setGapQueue(gaps);
    askNextGap(gaps, draft);
  }

  async function handleItemPick(text: string) {
    const bulletMatch = text.match(/^(\d+)\.\s/);
    const pureNumber = /^\d+$/.test(text.trim());
    const idx = bulletMatch ? parseInt(bulletMatch[1]) : pureNumber ? parseInt(text.trim()) : NaN;
    const maxIdx = catalogCandidates.length + 1;
    if (!idx || idx < 1 || idx > maxIdx) {
      push({
        role: "agent", text: `Please pick 1–${maxIdx} from the list above.`,
        options: [...catalogCandidates.map((m, i) => `${i + 1}. ${m.itemName} — ${m.currency} ${m.unitPrice}`), `${maxIdx}. None of these — source externally`],
      });
      return;
    }
    const chosen = idx <= catalogCandidates.length ? catalogCandidates[idx - 1] : null;
    push({ role: "user", text: chosen ? chosen.itemName : "None of these — source externally" });
    if (!draft || !decision) return;
    applyDecisionMatch(draft, decision, chosen, "");
  }

  function handleDecisionConfirmText(text: string) {
    push({ role: "user", text });
    const lower = text.toLowerCase();
    if (lower.includes("yes") || lower.includes("continue")) { confirmAndAskGaps(); return; }
    if (lower.includes("no") || lower.includes("not")) {
      if (!draft || !decision) return;
      applyDecisionMatch(draft, decision, null, "");
      return;
    }
    push({ role: "agent", text: "Please choose one of the options above, or type 'yes' to continue." });
  }

  async function handleUnderstand(text: string) {
    push({ role: "user", text });
    push({ role: "loading", text: "Understanding your request…" });
    setBusy(true);
    const { ok, data } = await api<{ extracted: ExtractedRequirement; decision: IntakeDecision | null; categories: string[]; error?: string }>("/api/intake/understand", "POST", { text });
    setMessages(p => p.filter(m => m.role !== "loading"));
    setBusy(false);
    if (!ok) { push({ role: "error", text: data.error || "Couldn't understand that — try rephrasing." }); return; }

    const { extracted, decision: dec } = data;
    setConfidence(extracted.confidence);
    setCategories(data.categories ?? []);
    const confidenceNote = extracted.confidence === "heuristic" ? " _(keyword-based, no LLM connected — please double check)_" : "";

    const newDraft: Draft = {
      title: extracted.title, category: extracted.category, quantity: extracted.quantity,
      unitPrice: null, deliveryLocation: extracted.deliveryLocation,
      requiredDate: extracted.requiredDate, priority: extracted.priority,
      businessJustification: extracted.businessJustification,
      costCenter: null, chartOfAccountId: "", glCoding: {}, currency: "USD",
      itemType: "GOODS", pricingType: "QUANTITY", unit: null, amount: null,
    };
    setDraft(newDraft);

    if (!extracted.category || !dec) {
      const cats = data.categories ?? [];
      push({
        role: "agent",
        text: cats.length > 0
          ? `I couldn't confidently tell what category this falls under${confidenceNote}. Pick one below, or just type it.`
          : `I couldn't confidently tell what category this falls under${confidenceNote}. What category is it? (e.g. IT Hardware, Office Supplies)`,
        options: cats.length > 0 ? cats.map((c, i) => `${i + 1}. ${c}`) : undefined,
      });
      setStep("CATEGORY_PICK");
      return;
    }

    askItemType(newDraft, dec, confidenceNote);
  }

  async function handleCategoryPick(text: string) {
    // Two distinct "this is an index, not free text" signals: a button click sends
    // "N. Label" (bulletMatch); a manually-typed bare number is index selection too.
    // Anything else — including text that merely starts with a digit, e.g. "5G
    // Equipment" — is free text.
    const bulletMatch = text.match(/^(\d+)\.\s/);
    const pureNumber = /^\d+$/.test(text.trim());
    const isIndexSelection = categories.length > 0 && (!!bulletMatch || pureNumber);
    const idx = bulletMatch ? parseInt(bulletMatch[1]) : pureNumber ? parseInt(text.trim()) : NaN;
    const matched = isIndexSelection ? categories[idx - 1] : categories.find(c => c.toLowerCase().includes(text.toLowerCase()));

    if (isIndexSelection && !matched) {
      push({ role: "agent", text: `Please pick 1–${categories.length}, or just type the category name.`, options: categories.length > 0 ? categories.map((c, i) => `${i + 1}. ${c}`) : undefined });
      return;
    }
    // Free-text fallback: if it doesn't match a known category (or none are configured
    // for this org yet), accept whatever the user typed as a custom category rather
    // than blocking them — the alternative is an unrecoverable dead end.
    const category = matched ?? text.trim();
    if (!category) { push({ role: "agent", text: "What category is this?" }); return; }
    if (!draft) return;

    push({ role: "user", text: category });
    const updatedDraft: Draft = { ...draft, category, title: draft.title || category };
    setDraft(updatedDraft);

    push({ role: "loading", text: "Checking catalog and suppliers…" });
    setBusy(true);
    const { ok, data } = await api<{ decision: IntakeDecision; error?: string }>("/api/intake/decision", "POST", { category, quantity: draft.quantity, title: updatedDraft.title });
    setMessages(p => p.filter(m => m.role !== "loading"));
    setBusy(false);
    if (!ok) { push({ role: "error", text: data.error || "Something went wrong." }); return; }

    askItemType(updatedDraft, data.decision, "");
  }

  function handleGapAnswer(text: string) {
    const field = gapQueue[0];
    if (!field || !draft) return;
    const skip = text.toLowerCase() === "skip";
    push({ role: "user", text });

    // A date phrase the server can't parse would otherwise be silently dropped —
    // stored as null with no signal back to the requestor. Catch it here instead.
    if (field === "requiredDate" && !skip && !isRecognizedDatePhrase(text)) {
      push({ role: "agent", text: "I couldn't understand that date — try something like **'next month'**, **'ASAP'**, **'in 2 weeks'**, or a specific date (e.g. 2026-09-15)." });
      return;
    }

    const updated: Draft = { ...draft };
    if (field === "quantity") updated.quantity = skip ? null : parseInt(text.replace(/\D/g, "")) || null;
    if (field === "unitPrice") updated.unitPrice = skip ? null : parseFloat(text.replace(/[^\d.]/g, "")) || null;
    if (field === "unit") updated.unit = skip ? null : (pickFromList(text, units)?.label ?? text);
    if (field === "amount") updated.amount = skip ? null : parseFloat(text.replace(/[^\d.]/g, "")) || null;
    if (field === "deliveryLocation") updated.deliveryLocation = skip ? null : (pickFromList(text, deliveryAddresses)?.label ?? text);
    if (field === "costCenter") updated.costCenter = skip ? null : (pickFromList(text, costCenters)?.label ?? text);
    if (field === "requiredDate") updated.requiredDate = skip ? null : text;
    if (field === "businessJustification") updated.businessJustification = skip ? null : text;
    setDraft(updated);

    const rest = gapQueue.slice(1);
    setGapQueue(rest);
    askNextGap(rest, updated);
  }

  function showConfirmWith(d: Draft) {
    setStep("CONFIRM");
    const isAmountBased = d.itemType === "SERVICES" && d.pricingType === "AMOUNT";
    const amount = isAmountBased
      ? (d.amount ? `${d.currency} ${d.amount.toLocaleString()}` : "TBD")
      : (d.unitPrice && d.quantity ? `${d.currency} ${(d.unitPrice * d.quantity).toLocaleString()}` : "TBD");
    const qtyLine = isAmountBased ? "Fixed amount" : `Qty: ${d.quantity ?? "—"}${d.unit ? ` ${d.unit}` : ""}`;
    push({
      role: "agent",
      text: `📋 **Ready to submit:**\n\n**${d.title}**\nCategory: ${d.category ?? "—"} · Type: ${d.itemType === "SERVICES" ? "Service" : "Goods"} · ${qtyLine} · Est. amount: ${amount}\nDelivery: ${d.deliveryLocation ?? "—"} · Cost center: ${d.costCenter ?? "—"} · Needed: ${d.requiredDate ?? "—"} · Priority: ${d.priority}${d.chartOfAccountId && Object.keys(d.glCoding).length > 0 ? `\nGL coding: ${Object.values(d.glCoding).join(" - ")}` : ""}${d.supplierName ? `\nSupplier: ${d.supplierName}` : ""}${d.businessJustification ? `\nJustification: ${d.businessJustification}` : ""}\n\nShall I submit this for approval?`,
      options: ["✅ Submit for approval", "❌ Start over"],
    });
  }

  async function handleSubmitRequisition() {
    if (!draft) return;
    push({ role: "loading", text: "Submitting requisition…" });
    setBusy(true);
    const { ok, data } = await api<{ requisition?: { id: string; requisitionNumber: string; approvalSteps: { stepLabel: string | null; stepType: string }[] }; warning?: string | null; error?: string }>(
      "/api/intake/submit", "POST",
      {
        title: draft.title, category: draft.category || "Uncategorized", priority: draft.priority,
        deliveryLocation: draft.deliveryLocation, requiredDate: draft.requiredDate,
        businessJustification: draft.businessJustification, intakeSource: "CHATBOT",
        itemType: draft.itemType, pricingType: draft.pricingType, unit: draft.unit ?? undefined,
        quantity: draft.pricingType === "AMOUNT" ? 1 : draft.quantity ?? 1,
        unitPrice: draft.pricingType === "AMOUNT" ? draft.amount ?? 0 : draft.unitPrice ?? 0,
        supplierName: draft.supplierName,
        costCenter: draft.costCenter ?? undefined,
        chartOfAccountId: draft.chartOfAccountId || undefined,
        glCoding: Object.keys(draft.glCoding).length > 0 ? draft.glCoding : undefined,
        currency: draft.currency,
      }
    );
    setMessages(p => p.filter(m => m.role !== "loading"));
    setBusy(false);
    if (!ok || !data.requisition) { push({ role: "error", text: data.error || "Failed to submit. Please try again." }); return; }

    const steps = data.requisition.approvalSteps ?? [];
    push({
      role: "success",
      text: `🎉 **Submitted!**\n\nRequisition **${data.requisition.requisitionNumber}** is on its way.${steps.length ? `\n\nApproval path: ${steps.map(s => s.stepLabel ?? s.stepType).join(" → ")}` : "\n\nNo approval required — auto-approved."}${data.warning ? `\n\n⚠️ ${data.warning}` : ""}`,
      options: ["📄 View requisition", "➕ Submit another"],
    });
    setStep("WELCOME");
    setDraft(null);
    setGapQueue([]);
    (window as unknown as { __lastReqId?: string }).__lastReqId = data.requisition.id;
  }

  function handleOption(opt: string) {
    if (opt.includes("Onboard a supplier")) {
      push({ role: "user", text: opt });
      window.dispatchEvent(new Event("veltriance:onboard-supplier"));
      push({ role: "agent", text: "Opened the Supplier Assistant — once onboarded, come back and I'll route this request to them." });
      return;
    }
    if (opt.includes("Continue anyway")) {
      push({ role: "user", text: opt });
      if (!draft) return;
      const gaps = computeGaps(draft);
      setGapQueue(gaps);
      askNextGap(gaps, draft);
      return;
    }
    if (opt.includes("Yes, use this item") || opt === "✅ Continue") {
      push({ role: "user", text: opt });
      confirmAndAskGaps();
      return;
    }
    if (opt.includes("Not the right item")) {
      push({ role: "user", text: opt });
      if (!draft || !decision) return;
      applyDecisionMatch(draft, decision, null, "");
      return;
    }
    if (opt.includes("Submit for approval")) { push({ role: "user", text: opt }); handleSubmitRequisition(); return; }
    if (opt.includes("Start over")) {
      push({ role: "user", text: opt });
      setDraft(null); setGapQueue([]); setStep("WELCOME");
      push({ role: "agent", text: "No problem — tell me again what you need." });
      return;
    }
    if (opt.includes("View requisition")) {
      const id = (window as unknown as { __lastReqId?: string }).__lastReqId;
      if (id) router.push(`/dashboard/requisitions/${id}`);
      return;
    }
    if (opt.includes("Submit another")) {
      push({ role: "user", text: opt });
      push({ role: "agent", text: "What do you need?" });
      return;
    }

    // Fallback — e.g. numbered category options during CATEGORY_PICK.
    handleSend(opt);
  }

  async function handleSend(raw?: string) {
    const text = (raw ?? input).trim();
    if (!text || busy) return;
    setInput("");
    if (step === "WELCOME") { await handleUnderstand(text); return; }
    if (step === "CATEGORY_PICK") { await handleCategoryPick(text); return; }
    if (step === "ITEM_TYPE_PICK") { handleItemTypePick(text); return; }
    if (step === "PRICING_TYPE_PICK") { handlePricingTypePick(text); return; }
    if (step === "ITEM_PICK") { await handleItemPick(text); return; }
    if (step === "SUPPLIER_PICK") { await handleSupplierPick(text); return; }
    if (step === "DECISION_CONFIRM") { handleDecisionConfirmText(text); return; }
    if (step === "COA_PICK") { confirmCoaStep(); return; }
    if (step === "GAP_FILL") { handleGapAnswer(text); return; }
    if (step === "CONFIRM") {
      push({ role: "user", text });
      if (text.toLowerCase().includes("yes") || text.toLowerCase().includes("submit")) await handleSubmitRequisition();
      else { setDraft(null); setStep("WELCOME"); push({ role: "agent", text: "Cancelled. What do you need?" }); }
      return;
    }
    if (step === "REVIEW") { push({ role: "user", text }); return; }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-gray-100 flex flex-col overflow-hidden" style={{ height: "min(680px, 90vh)" }}>
        <div className="bg-gradient-to-r from-brand to-brand-light px-5 py-4 flex items-center gap-3 shrink-0">
          <div className="size-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0"><Sparkles className="size-4 text-white" /></div>
          <div className="flex-1"><p className="text-sm font-bold text-white">Aria</p><p className="text-[11px] text-white/60">Conversational procurement intake</p></div>
          <button onClick={onClose} className="text-white/60 hover:text-white"><X className="size-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 min-h-0 bg-gray-50/40">
          {messages.map((msg, i) => (
            <div key={i}>
              {msg.role === "loading" ? (
                <div className="flex items-center gap-2 text-xs text-gray-400 py-1 pl-1"><Loader2 className="size-3.5 animate-spin shrink-0 text-brand" /><span>{msg.text}</span></div>
              ) : msg.role === "user" ? (
                <div className="flex justify-end"><div className="max-w-[80%] bg-brand text-white text-xs px-4 py-2.5 rounded-2xl rounded-br-sm leading-relaxed shadow-sm">{msg.text}</div></div>
              ) : (
                <div className="flex gap-2.5 items-end">
                  <div className={`size-7 rounded-full flex items-center justify-center shrink-0 mb-0.5 shadow-sm ${msg.role === "success" ? "bg-emerald-500" : msg.role === "error" ? "bg-red-500" : "bg-brand"}`}>
                    {msg.role === "success" ? <CheckCircle2 className="size-4 text-white" /> : msg.role === "error" ? <AlertCircle className="size-4 text-white" /> : <Sparkles className="size-3.5 text-white" />}
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className={`text-xs leading-relaxed px-4 py-3 rounded-2xl rounded-bl-sm shadow-sm whitespace-pre-wrap ${msg.role === "success" ? "bg-emerald-50 border border-emerald-200 text-emerald-900" : msg.role === "error" ? "bg-red-50 border border-red-200 text-red-800" : "bg-white border border-gray-100 text-gray-800"}`}>
                      {bold(msg.text)}
                    </div>
                    {msg.options && msg.options.length > 0 && (
                      <div className="space-y-1.5 pl-0.5">
                        {msg.options.map((opt, oi) => (
                          <button key={oi} onClick={() => !busy && handleOption(opt)} disabled={busy}
                            className="flex items-center gap-2 text-left w-full text-xs font-medium bg-white border border-gray-200 hover:border-brand hover:bg-brand/5 text-gray-700 hover:text-brand px-3 py-2 rounded-xl transition-all duration-150 disabled:opacity-50 shadow-sm">
                            <ChevronRight className="size-3 text-moss shrink-0" /><span>{opt}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
          {step === "COA_PICK" && draft && (
            <div className="flex gap-2.5 items-end">
              <div className="size-7 rounded-full flex items-center justify-center shrink-0 mb-0.5 shadow-sm bg-brand"><Sparkles className="size-3.5 text-white" /></div>
              <div className="flex-1 min-w-0 bg-white border border-gray-100 rounded-2xl rounded-bl-sm shadow-sm p-3">
                <GlCodingPanel
                  chartOfAccountId={draft.chartOfAccountId}
                  glCoding={draft.glCoding}
                  onCoaChange={(id, currency) => setDraft(d => d ? { ...d, chartOfAccountId: id, glCoding: {}, currency: currency ?? d.currency } : d)}
                  onCodingChange={coding => setDraft(d => d ? { ...d, glCoding: coding } : d)}
                  compact
                />
                <button onClick={confirmCoaStep} disabled={busy}
                  className="mt-3 w-full bg-brand text-white text-xs font-medium py-2 rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50">
                  Confirm & continue
                </button>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="px-4 py-3 border-t border-gray-100 shrink-0 bg-white">
          <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 focus-within:border-brand focus-within:ring-1 focus-within:ring-brand/15 transition-all">
            <input
              ref={inputRef} value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !busy) { e.preventDefault(); handleSend(); } }}
              placeholder={step === "WELCOME" ? "I need..." : "Type your response…"}
              disabled={busy || !!missingConfig}
              className="flex-1 text-xs bg-transparent outline-none text-gray-800 placeholder:text-gray-400 disabled:opacity-40"
            />
            <button onClick={() => handleSend()} disabled={!input.trim() || busy || !!missingConfig} className="size-7 bg-brand rounded-lg flex items-center justify-center disabled:opacity-30 hover:bg-brand-hover transition-colors shrink-0">
              {busy ? <Loader2 className="size-3 text-white animate-spin" /> : <Send className="size-3 text-white" />}
            </button>
          </div>
          {confidence === "heuristic" && step !== "WELCOME" && <p className="text-[11px] text-amber-500 mt-1 text-center">AI isn&apos;t available right now, so please check what we picked up.</p>}
        </div>

        {missingConfig && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 rounded-2xl p-6">
            <div className="bg-white rounded-2xl shadow-xl p-5 max-w-xs w-full text-center space-y-3">
              <AlertTriangle className="size-8 text-amber-500 mx-auto" />
              <p className="text-sm font-semibold text-gray-900">No {missingConfig.label.toLowerCase()} configured</p>
              <p className="text-xs text-gray-500 leading-relaxed">
                Your organization hasn&rsquo;t set up any {missingConfig.label.toLowerCase()} values yet.
                Contact your Admin team to configure this under <strong>Admin → Lookups</strong> (type: {missingConfig.lookupType}).
              </p>
              <button onClick={dismissMissingConfig}
                className="w-full bg-brand text-white text-xs font-medium py-2 rounded-lg hover:bg-brand-hover transition-colors">
                OK, continue without it
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
