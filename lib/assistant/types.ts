import type { JourneyState } from "@/lib/requisition-journey";
import type { Tone } from "@/lib/requisition-status";
import type { AreaKey } from "@/lib/assistant/areas";

// What an answer looks like. No database, so the browser can use it too.

export type Item = { label: string; href?: string; detail?: string; /** On the right: an amount, a percentage. */ value?: string; status?: { label: string; tone: Tone } };
export type Found = {
  text: string;
  /** How many of each, linking to that list. */
  counts?: { label: string; n: number; href?: string }[];
  facts?: [string, string][];
  items?: Item[];
  /** Where a record has got to. */
  journey?: { state: JourneyState; title: string; detail?: string }[];
  /** How to do something, in order. */
  steps?: string[];
  /** A last remark, such as a limit worth knowing. */
  note?: string;
  links: { label: string; href: string; detail?: string }[];
  /** What someone might ask next. */
  next?: string[];
  /** What this was about, sent back with the next question so "it" and "those" mean something. */
  about?: About;
};
export type RecordKind = "request" | "order" | "invoice" | "supplier" | "sourcing" | "contract";
export type About = { area: AreaKey; record?: { kind: RecordKind; id: string } };
