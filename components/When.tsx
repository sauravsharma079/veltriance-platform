"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};
const write = (iso: string, zone?: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", ...(zone && { timeZone: zone }) });

/** A moment in the reader's own time. The server doesn't know their time zone, so until the page is live it says UTC. */
export function When({ at }: { at: string }) {
  const text = useSyncExternalStore(never, () => write(at), () => `${write(at, "UTC")} UTC`);
  return <time dateTime={at}>{text}</time>;
}

/** For a date and time field: a stored moment in the reader's own time, and back again. */
export const toLocalInput = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
