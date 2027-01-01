// Questions, answers and what's kept beside them on a draft. No database, so the pages can use it too.

export type Question = { fieldKey: string; name: string; fieldType: string; required: boolean; options: string[]; helpText: string | null };
export type Answers = Record<string, string | number | boolean>;

const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
export const unanswered = (questions: Question[], answers: Answers | null | undefined): Question[] => questions.filter(q => q.required && empty(answers?.[q.fieldKey]));

/** Something kept on a draft for us, not an answer someone gave. Never shown. */
export const isPrivateKey = (key: string) => key.startsWith("_");

/** A draft written from an email may name a supplier nobody knows. They go on file only once the requester confirms it. */
export const NEW_SUPPLIER = "_newSupplier";
export function newSupplierOn(answers: unknown): { name: string; email: string | null } | null {
  const v = (answers as Record<string, unknown> | null)?.[NEW_SUPPLIER] as { name?: unknown; email?: unknown } | undefined;
  return typeof v?.name === "string" && v.name ? { name: v.name, email: typeof v.email === "string" ? v.email : null } : null;
}
/** On a draft written from a message that named no supplier, or that someone asked Procurement to fill in. */
export const FIND_SUPPLIER = "_findSupplier";
