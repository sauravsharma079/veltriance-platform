"use client";

import { useEffect, useState } from "react";
import { request } from "@/lib/request";

export type CustomFieldDef = {
  id: string;
  fieldKey: string;
  name: string;
  fieldType: "TEXT" | "NUMBER" | "DATE" | "DROPDOWN" | "CHECKBOX" | "TEXTAREA";
  required: boolean;
  options: string[];
  helpText: string | null;
};

export type FieldAnswers = Record<string, string | number | boolean>;

type Props = {
  entity: "REQUISITION" | "SUPPLIER" | "PURCHASE_ORDER";
  category: string;
  answers: FieldAnswers;
  onChange: (answers: FieldAnswers) => void;
  /** null when the questions couldn't be loaded: some may be required, so the form mustn't go on without them. */
  onFieldsLoaded?: (fields: CustomFieldDef[] | null) => void;
  /** What to put around the questions. Left out when there are none, so no empty box is shown. */
  within?: (panel: React.ReactNode) => React.ReactNode;
};

export function DynamicFieldsPanel({ entity, category, answers, onChange, onFieldsLoaded, within = panel => panel }: Props) {
  const [fields, setFields] = useState<CustomFieldDef[]>([]);
  const [loading, setLoading] = useState(false);
  const [broken, setBroken] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!category) { setFields([]); onFieldsLoaded?.([]); return; }
    // Only the category chosen last counts, however late an earlier one answers.
    let current = true;
    setLoading(true);
    request(`/api/admin/custom-fields?entity=${entity}&category=${encodeURIComponent(category)}&active=true`)
      .then(async r => {
        if (!current) return;
        setBroken(!r.ok);
        if (!r.ok) { setFields([]); onFieldsLoaded?.(null); return; }
        const loaded = (await r.json()).fields ?? [];
        if (!current) return;
        setFields(loaded);
        onFieldsLoaded?.(loaded);
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, category, tries]);

  if (!category) return null;
  if (loading && fields.length === 0) return null;
  // Asked again in place, so nothing already typed into the form is lost.
  if (broken) return within(<p role="alert" className="text-sm text-red-700">Some questions for this category couldn&apos;t be loaded. <button type="button" onClick={() => setTries(n => n + 1)} className="font-medium underline">Try again</button></p>);
  if (fields.length === 0) return null;

  function set(key: string, value: string | number | boolean) {
    onChange({ ...answers, [key]: value });
  }

  return within(
    <div className="grid sm:grid-cols-2 gap-4">
      {fields.map(f => (
        <div key={f.id} className={f.fieldType === "TEXTAREA" ? "sm:col-span-2" : ""}>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            {f.name} {f.required && <span className="text-red-500">*</span>}
          </label>
          {f.fieldType === "TEXT" && (
            <input className="input" value={String(answers[f.fieldKey] ?? "")} onChange={e => set(f.fieldKey, e.target.value)} />
          )}
          {f.fieldType === "NUMBER" && (
            <input type="number" className="input" value={String(answers[f.fieldKey] ?? "")}
              onChange={e => set(f.fieldKey, e.target.value === "" ? "" : Number(e.target.value))} />
          )}
          {f.fieldType === "DATE" && (
            <input type="date" className="input" value={String(answers[f.fieldKey] ?? "")} onChange={e => set(f.fieldKey, e.target.value)} />
          )}
          {f.fieldType === "TEXTAREA" && (
            <textarea rows={3} className="input resize-none" value={String(answers[f.fieldKey] ?? "")} onChange={e => set(f.fieldKey, e.target.value)} />
          )}
          {f.fieldType === "DROPDOWN" && (
            <select className="input" value={String(answers[f.fieldKey] ?? "")} onChange={e => set(f.fieldKey, e.target.value)}>
              <option value="">— Select —</option>
              {f.options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          )}
          {f.fieldType === "CHECKBOX" && (
            <label className="flex items-center gap-2 cursor-pointer h-[38px]">
              <input type="checkbox" checked={Boolean(answers[f.fieldKey])} onChange={e => set(f.fieldKey, e.target.checked)} />
              {f.helpText && <span className="text-xs text-gray-500">{f.helpText}</span>}
            </label>
          )}
          {f.fieldType !== "CHECKBOX" && f.helpText && (
            <p className="text-[11px] text-gray-400 mt-1">{f.helpText}</p>
          )}
        </div>
      ))}
    </div>
  );
}
