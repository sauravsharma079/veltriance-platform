// One description of the whole report. The page, the workbook, the slides and the PDF are all drawn from it, so a figure can't
// differ between them.

export type Unit = "money" | "count" | "days" | "percent";
export type Shade = "main" | "pale" | "good" | "waiting" | "bad" | "quiet";
export type Figure = { key: string; label: string; unit: Unit; value: number | null; /** The same stretch before this one. */ before?: number | null; /** Which way is good news, when one is. */ better?: "up" | "down"; note?: string };
type Common = { key: string; /** What the chart shows, said as a finding. */ title: string; /** What's being measured. */ what: string; unit: Unit };
export type Block =
  | (Common & { kind: "columns"; series: string[]; rows: { label: string; values: number[] }[] })
  | (Common & { kind: "lines"; series: string[]; rows: { label: string; values: (number | null)[] }[] })
  | (Common & { kind: "bars"; rows: { label: string; value: number; note?: string; href?: string; /** Choosing it narrows the report. */ pick?: { filter: "category" | "department"; value: string } }[] })
  | (Common & { kind: "parts"; rows: { label: string; value: number; shade: Shade }[] })
  | (Common & { kind: "heat"; columns: string[]; rows: { label: string; values: number[] }[] });
export type Section = { key: string; label: string; figures: Figure[]; blocks: Block[]; /** Shown instead when there's nothing to draw. */ empty: string };
export type Column = { label: string; kind: "text" | "money" | "date" | "count"; /** Of a money column that isn't in the currency the row names. */ currency?: string };
export type Sheet = { name: string; columns: Column[]; rows: (string | number | Date | null)[][] };
export type Report = { company: string; currency: string; months: number; from: Date; to: Date; madeAt: Date; filters: { label: string; value: string }[]; /** Records left out of the sums because there's no rate for their currency. */ otherCurrencies: number; /** How other currencies were added in, when there were any. */ converted: string | null; points: string[]; sections: Section[]; sheets: Sheet[] };

export type Choice = { months: number; category: string | null; department: string | null; currency: string | null };
