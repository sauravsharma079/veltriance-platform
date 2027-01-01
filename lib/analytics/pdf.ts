import PDFDocument from "pdfkit";
import { change, say } from "@/lib/analytics/build";
import { C, HEAT, heading, heatStep, leftOut, narrowed, seriesColour, SHADES } from "@/lib/analytics/look";
import type { Block, Figure, Report } from "@/lib/analytics/types";
import { axis } from "@/lib/dashboard-numbers";

// The PDF report, drawn on A4 and ready to send or print.

const W = 595.28, H = 841.89, EDGE = 42, WIDE = W - EDGE * 2, END = H - 52, GAP = 26;
const c = (hex: string) => `#${hex}`;
type Doc = PDFKit.PDFDocument;

export async function reportPdf(r: Report, art: { regular: Uint8Array; bold: Uint8Array; cover: Uint8Array }): Promise<Uint8Array> {
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, font: Buffer.from(art.regular) as never, lang: "en-GB", displayTitle: true, info: { Title: `${r.company} analytics`, Author: "Ocriwa", CreationDate: r.madeAt } }), parts: Buffer[] = [];
  const done = new Promise<Uint8Array>((ok, no) => { doc.on("data", (d: Buffer) => parts.push(d)); doc.on("end", () => ok(Buffer.concat(parts))); doc.on("error", no); });
  doc.registerFont("regular", Buffer.from(art.regular)); doc.registerFont("bold", Buffer.from(art.bold));
  const p = pen(doc), money = (v: number | null, b: { unit: Block["unit"] }, full = false) => say(v, b.unit, r.currency, full);
  let y = 0;
  const page = () => { doc.addPage(); y = EDGE; }, room = (h: number) => { if (y + h > END) page(); };

  // The cover sits on top of the first page.
  const high = (W * 460) / 1440, top = 46;
  doc.rect(0, 0, W, top + 1).fill(c(C.sky)); doc.image(Buffer.from(art.cover), 0, top, { width: W, height: high });
  p.text(r.company, EDGE, 34, { size: 11, bold: true, colour: C.brand, w: 330 }); p.text("Spending and buying", EDGE, 50, { size: 25, bold: true, colour: C.ink, w: 380 }); p.text(heading(r), EDGE, 86, { size: 10, w: 380 });
  if (r.filters.length) p.text(narrowed(r), EDGE, 101, { size: 9, w: 380 });
  y = top + high + 24;

  if (r.points.length) {
    const h = 34 + r.points.reduce((n, t) => n + p.tall(t, 9.5, WIDE - 50) + 5, 0);
    doc.roundedRect(EDGE, y, WIDE, h, 7).fill(c(C.soft)); p.text("Worth knowing", EDGE + 16, y + 11, { size: 11.5, bold: true, colour: C.ink });
    let at = y + 30; for (const t of r.points) { doc.circle(EDGE + 19, at + 6.5, 1.8).fill(c(C.brand)); p.text(t, EDGE + 29, at, { size: 9.5, w: WIDE - 50, lines: 3 }); at += p.tall(t, 9.5, WIDE - 50) + 5; }
    y += h + 18;
  }

  const figures = (list: Figure[]) => {
    const n = 4, h = 62, w = WIDE / n, rows = Math.ceil(list.length / n); room(rows * h + 20);
    doc.roundedRect(EDGE, y, WIDE, rows * h, 7).lineWidth(0.75).stroke(c(C.line));
    for (let i = 1; i < rows; i++) doc.moveTo(EDGE, y + i * h).lineTo(EDGE + WIDE, y + i * h).stroke(c(C.line));
    for (let i = 1; i < n; i++) doc.moveTo(EDGE + i * w, y).lineTo(EDGE + i * w, y + rows * h).stroke(c(C.line));
    list.forEach((f, i) => {
      const x = EDGE + (i % n) * w + 11, t = y + Math.floor(i / n) * h + 9, d = change(f), colour = d?.good == null ? C.text : d.good ? C.good : C.bad;
      p.text(f.label, x, t, { size: 8, colour: C.quiet, w: w - 16 }); p.text(say(f.value, f.unit, r.currency), x, t + 12, { size: 15, bold: true, colour: C.ink, w: w - 16 });
      if (d) { doc.polygon(...(d.up ? [[x, t + 41], [x + 5, t + 41], [x + 2.5, t + 36.5]] : [[x, t + 36.5], [x + 5, t + 36.5], [x + 2.5, t + 41]]) as [number, number][]).fill(c(colour)); p.text(d.text, x + 8, t + 33.5, { size: 7.5, bold: true, colour, w: w - 24 }); }
      else if (f.note) p.text(f.note, x, t + 33.5, { size: 7.5, colour: C.quiet, w: w - 16 });
    });
    y += rows * h + 22;
  };

  const height = (b: Block, w: number) => 34 + p.tall(b.title, 11, w) - 15 + (b.kind === "columns" || b.kind === "lines" ? (b.series.length > 1 ? 14 : 0) + 132 + 18 : b.kind === "bars" ? b.rows.length * 24 : b.kind === "parts" ? 32 + b.rows.length * 16 : 16 + b.rows.length * 21);
  const draw = (b: Block, x: number, at: number, w: number) => {
    p.text(b.title, x, at, { size: 11, bold: true, colour: C.ink, w, lines: 3 }); let t = at + p.tall(b.title, 11, w) + 1;
    p.text(b.what, x, t, { size: 8, colour: C.quiet, w }); t += 18;
    if (b.kind === "bars") {
      const peak = b.unit === "percent" ? 100 : Math.max(...b.rows.map(q => q.value), 1);
      for (const q of b.rows) {
        const amount = money(q.value, b), note = q.note ?? "", nw = note ? Math.max(28, p.wide(note, 7.5) + 6) : 0, aw = p.wide(amount, 8.5, true) + 2;
        p.text(q.label, x, t, { size: 8.5, w: w - nw - aw - 8 }); p.text(amount, x + w - nw - aw, t, { size: 8.5, bold: true, colour: C.ink, w: aw + 2 }); if (note) p.text(note, x + w - nw, t + 0.8, { size: 7.5, colour: C.quiet, w: nw, right: true });
        doc.rect(x, t + 13, w, 5).fill(c(C.faint)); if (q.value > 0) doc.rect(x, t + 13, Math.max(1.5, (q.value / peak) * w), 5).fill(c(C.ordered)); t += 24;
      }
    } else if (b.kind === "parts") {
      const all = b.rows.reduce((n, q) => n + q.value, 0) || 1, shown = b.rows.filter(q => q.value > 0), usable = w - (shown.length - 1) * 1.5; let left = x;
      for (const q of shown) { const size = (q.value / all) * usable; doc.rect(left, t, size, 20).fill(c(SHADES[q.shade])); left += size + 1.5; }
      t += 30; for (const q of b.rows) { doc.rect(x, t + 3, 6.5, 6.5).fill(c(SHADES[q.shade])); p.text(q.label, x + 12, t, { size: 8.5, w: w - 110 }); p.text(money(q.value, b), x + w - 100, t, { size: 8.5, bold: true, colour: C.ink, w: 70, right: true }); p.text(`${Math.round((q.value / all) * 100)}%`, x + w - 28, t + 0.8, { size: 7.5, colour: C.quiet, w: 28, right: true }); t += 16; }
    } else if (b.kind === "heat") {
      const first = 128, each = (w - first) / b.columns.length, peak = Math.max(...b.rows.flatMap(q => q.values), 1), size = b.columns.length > 8 ? 6.8 : 8;
      b.columns.forEach((m, i) => p.text(m, x + first + i * each, t, { size: 7.5, colour: C.quiet, w: each, centre: true })); t += 14;
      for (const q of b.rows) { p.text(q.label, x, t + 4, { size: 8.5, w: first - 8 }); q.values.forEach((v, i) => { const k = heatStep(v, peak); doc.rect(x + first + i * each, t, each - 1.5, 19.5).fill(c(HEAT[k])); p.text(v ? money(v, b) : "–", x + first + i * each, t + 9.75 - size * 0.68, { size, colour: k > 3 ? C.white : k ? C.ink : C.quiet, w: each - 1.5, centre: true }); }); t += 21; }
    } else {
      if (b.series.length > 1) { let k = x; b.series.forEach((name, i) => { doc.rect(k, t + (b.kind === "lines" ? 5 : 2.5), b.kind === "lines" ? 12 : 6.5, b.kind === "lines" ? 1.6 : 6.5).fill(c(seriesColour(b, i))); p.text(name, k + (b.kind === "lines" ? 16 : 11), t, { size: 8 }); k += p.wide(name, 8) + 34; }); t += 14; }
      const values = b.rows.flatMap(q => q.values.map(v => v ?? 0)), ticks = axis(Math.max(...values, 0)).filter(k => b.unit !== "count" || Number.isInteger(k)), peak = ticks.at(-1) || 1, side = Math.max(...ticks.map(k => p.wide(money(k, b), 7.5))) + 8, x0 = x + side, w0 = w - side, h0 = 124, base = t + 4 + h0, up = (v: number) => base - (v / peak) * h0, each = w0 / b.rows.length;
      for (const k of ticks) { doc.moveTo(x0, up(k)).lineTo(x0 + w0, up(k)).lineWidth(k ? 0.5 : 0.8).stroke(c(k ? C.line : "D1D5DB")); p.text(money(k, b), x, up(k) - 5.5, { size: 7.5, colour: C.quiet, w: side - 6, right: true }); }
      if (b.kind === "columns") b.rows.forEach((q, i) => {
        const n = q.values.length, bar = Math.min(n === 1 ? 34 : 17, (each * (n === 1 ? 0.6 : 0.34))), start = x0 + each * (i + 0.5) - (bar * n + 1.5 * (n - 1)) / 2;
        q.values.forEach((v, k) => { if (v > 0) doc.rect(start + k * (bar + 1.5), up(v), bar, base - up(v)).fill(c(seriesColour(b, k))); });
        if (n === 1 && q.values[0] > 0) p.text(money(q.values[0], b), x0 + each * i, up(q.values[0]) - 11, { size: 7.5, bold: true, colour: C.ink, w: each, centre: true });
      });
      else {
        const spot = (i: number, v: number) => [x0 + each * (i + 0.5), up(v)] as const, line = (k: number) => b.rows.flatMap((q, i) => (q.values[k] == null ? [] : [spot(i, q.values[k]!)]));
        const mine = line(0); if (mine.length > 1) { doc.moveTo(mine[0][0], base); for (const q of mine) doc.lineTo(...q); doc.lineTo(mine.at(-1)![0], base).closePath().fillOpacity(0.5).fill(c(C.tint)); doc.fillOpacity(1); }
        for (const k of [...b.series.keys()].reverse()) { const pts = line(k); if (pts.length < 2) continue; doc.moveTo(...pts[0]); for (const q of pts.slice(1)) doc.lineTo(...q); doc.lineWidth(1.8).lineJoin("round").stroke(c(seriesColour(b, k))); }
        const last = mine.at(-1); if (last) doc.circle(last[0], last[1], 3.4).lineWidth(1.4).fillAndStroke(c(C.ordered), c(C.white));
      }
      const every = Math.ceil(b.rows.length / (w > 350 ? 12 : 6)), space = each * (b.rows.length > 12 ? every : 1);
      b.rows.forEach((q, i) => { if (b.rows.length <= 12 || i % every === 0) p.text(q.label, x0 + each * (i + 0.5) - space / 2, base + 5, { size: w < 300 && b.rows.length > 8 ? 6 : 7.5, colour: C.quiet, w: space, centre: true, lines: b.rows.length <= 5 ? 2 : 1 }); });
    }
  };

  r.sections.forEach((s, i) => {
    if (i) { y += 6; if (y > EDGE + 6) room(300); doc.addNamedDestination(s.key); p.text(s.label, EDGE, y, { size: 17, bold: true, colour: C.ink, w: WIDE }); y += 32; }
    doc.outline.addItem(s.label); figures(s.figures);
    if (!s.blocks.length) { p.text(s.empty, EDGE, y, { size: 9.5, colour: C.quiet, w: WIDE }); y += 30; return; }
    const heats = s.blocks.filter(b => b.kind === "heat"), rest = s.blocks.filter(b => b.kind !== "heat"), half = (WIDE - 28) / 2;
    for (const line of [...heats.map(b => [b]), ...Array.from({ length: Math.ceil(rest.length / 2) }, (_, k) => rest.slice(k * 2, k * 2 + 2))]) {
      const w = line.length === 1 ? WIDE : half, h = Math.max(...line.map(b => height(b, w))); room(h); line.forEach((b, k) => draw(b, EDGE + k * (half + 28), y, w)); y += h + GAP;
    }
  });
  if (leftOut(r)) { room(20); p.text(leftOut(r), EDGE, y, { size: 8.5, colour: C.quiet, w: WIDE }); }

  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) { doc.switchToPage(i); p.text(`${r.company}  ·  ${heading(r)}`, EDGE, H - 32, { size: 7.5, colour: C.quiet, w: 380 }); p.text(`Page ${i + 1} of ${count}`, W - EDGE - 100, H - 32, { size: 7.5, colour: C.quiet, w: 100, right: true }); }
  doc.end();
  return done;
}

/** Writing on the page. Text that doesn't fit ends in "…", and a letter the font doesn't have becomes "?" instead of a blank box. */
function pen(doc: Doc) {
  const set = (size: number, bold = false) => doc.font(bold ? "bold" : "regular").fontSize(size);
  const clean = (t: string) => { const f = (doc as never as { _font?: { font?: { hasGlyphForCodePoint?: (n: number) => boolean } } })._font?.font; return [...t.replace(/\u202f/g, "\u00a0").replace(/[\r\n\t]+/g, " ")].map(ch => (f?.hasGlyphForCodePoint?.(ch.codePointAt(0)!) === false ? "?" : ch)).join(""); };
  const wide = (t: string, size: number, bold = false) => { set(size, bold); return doc.widthOfString(clean(t)); };
  return {
    wide,
    /** How tall a heading or sentence is once wrapped, up to three lines. */
    tall: (t: string, size: number, w: number) => { set(size, size > 10); const one = doc.currentLineHeight(true); return Math.min(3, Math.max(1, Math.round(doc.heightOfString(clean(t), { width: w }) / one))) * one; },
    text(t: string, x: number, y: number, o: { size: number; bold?: boolean; colour?: string; w?: number; right?: boolean; centre?: boolean; lines?: number }) {
      set(o.size, o.bold); const one = doc.currentLineHeight(true);
      doc.fillColor(c(o.colour ?? C.text)).text(clean(t), x, y, { ...(o.w ? { width: o.w, height: one * (o.lines ?? 1) + 0.5, ellipsis: "…" } : { lineBreak: false }), align: o.right ? "right" : o.centre ? "center" : "left" });
    },
  };
}
