import { change } from "@/lib/analytics/build";
import { C, grid, HEAT, heading, heatStep, leftOut, narrowed, numberFormat, stored } from "@/lib/analytics/look";
import { chartXml, HEAD, letter, NS, opening, pack, rels, theme, x, type Files } from "@/lib/analytics/office";
import type { Block, Report } from "@/lib/analytics/types";

// The Excel workbook: a summary, a sheet for each part of the report with real charts beside the figures, and the records.

type Style = { size?: number; bold?: boolean; colour?: string; fill?: string; format?: string; align?: "left" | "right" | "center"; wrap?: boolean; under?: boolean; indent?: number };
type Cell = { v: string | number | Date | null; s?: Style };
type Page = { name: string; widths: number[]; rows: { cells: Record<number, Cell>; height?: number }[]; merges?: string[]; freeze?: number; filter?: string; charts?: { xml: (sheet: string) => string; from: [col: number, row: number]; to: [col: number, row: number]; words: string }[]; wide?: boolean };

const DAY = 86_400_000;
/** Excel counts days from 1900. The day is the one people see here, whatever the clock's zone. */
const serial = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY + 25569;

export function workbook(pages: Page[], title: string, at: Date): Uint8Array {
  const looks: Style[] = [{}], keys = new Map<string, number>([["{}", 0]]), formats = new Map<string, number>(), tidy = (list: string[]) => [...new Set(list)];
  const look = (s: Style = {}) => { const k = JSON.stringify(s); if (!keys.has(k)) { keys.set(k, looks.length); looks.push(s); } return keys.get(k)!; };
  const files: Files = { ...opening("xl/workbook.xml", "Microsoft Excel", title, at), "xl/theme/theme1.xml": theme() };
  let charts = 0, drawings = 0;
  pages.forEach((p, i) => {
    const rows = p.rows.map((r, n) => {
      const cells = Object.entries(r.cells).sort((a, b) => Number(a[0]) - Number(b[0])).map(([col, { v, s }]) => {
        const ref = `${letter(Number(col))}${n + 1}`, style = look(v instanceof Date ? { format: "d mmm yyyy", align: "left", ...s } : s);
        // Words are written as words, never as formulas, so nothing typed into a request can run in someone's Excel.
        return v === null || v === "" ? `<c r="${ref}" s="${style}"/>` : typeof v === "string" ? `<c r="${ref}" s="${style}" t="inlineStr"><is><t${v === v.trim() ? "" : ' xml:space="preserve"'}>${x(v.slice(0, 32_000))}</t></is></c>` : `<c r="${ref}" s="${style}"><v>${v instanceof Date ? serial(v) : v}</v></c>`;
      }).join("");
      return cells || r.height ? `<row r="${n + 1}"${r.height ? ` ht="${r.height}" customHeight="1"` : ""}>${cells}</row>` : "";
    }).join("");
    if (p.charts?.length) {
      const d = ++drawings, ids: [string, string, string][] = [];
      files[`xl/drawings/drawing${d}.xml`] = `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS.a}">${p.charts.map((c, k) => {
        const n = ++charts, spot = (tag: string, [col, row]: [number, number]) => `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
        files[`xl/charts/chart${n}.xml`] = c.xml(p.name); ids.push([`rId${k + 1}`, "chart", `../charts/chart${n}.xml`]);
        return `<xdr:twoCellAnchor>${spot("from", c.from)}${spot("to", c.to)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${k + 2}" name="Chart ${k + 1}" descr="${x(c.words)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS.c}"><c:chart xmlns:c="${NS.c}" xmlns:r="${NS.r}" r:id="rId${k + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
      }).join("")}</xdr:wsDr>`;
      files[`xl/drawings/_rels/drawing${d}.xml.rels`] = rels(ids); files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels([["rId1", "drawing", `../drawings/drawing${d}.xml`]]);
    }
    files[`xl/worksheets/sheet${i + 1}.xml`] = `${HEAD}<worksheet xmlns="${NS.s}" xmlns:r="${NS.r}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView${p.freeze ? "" : ' showGridLines="0"'}${i === 0 ? ' tabSelected="1"' : ""} workbookViewId="0">${p.freeze ? `<pane ySplit="${p.freeze}" topLeftCell="A${p.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${p.widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData>${p.filter ? `<autoFilter ref="${p.filter}"/>` : ""}${p.merges?.length ? `<mergeCells count="${p.merges.length}">${p.merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${p.wide === false ? "portrait" : "landscape"}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${x(title.replace(/&/g, "&&"))}&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>${p.charts?.length ? '<drawing r:id="rId1"/>' : ""}</worksheet>`;
  });
  const fonts = tidy(looks.map(s => `<font>${s.bold ? "<b/>" : ""}<sz val="${s.size ?? 10}"/><color rgb="FF${s.colour ?? C.text}"/><name val="Arial"/><family val="2"/></font>`)), fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', ...tidy(looks.filter(s => s.fill).map(s => `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`))];
  for (const s of looks) if (s.format && !formats.has(s.format)) formats.set(s.format, 164 + formats.size);
  const xfs = looks.map(s => `<xf numFmtId="${s.format ? formats.get(s.format) : 0}" fontId="${fonts.indexOf(`<font>${s.bold ? "<b/>" : ""}<sz val="${s.size ?? 10}"/><color rgb="FF${s.colour ?? C.text}"/><name val="Arial"/><family val="2"/></font>`)}" fillId="${s.fill ? fills.findIndex(f => f.includes(`FF${s.fill}`)) : 0}" borderId="${s.under ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="${s.wrap ? "top" : "center"}"${s.align ? ` horizontal="${s.align}"` : ""}${s.indent ? ` indent="${s.indent}"` : ""}${s.wrap ? ' wrapText="1"' : ""}/></xf>`);
  files["xl/styles.xml"] = `${HEAD}<styleSheet xmlns="${NS.s}">${formats.size ? `<numFmts count="${formats.size}">${[...formats].map(([f, id]) => `<numFmt numFmtId="${id}" formatCode="${x(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF${C.line}"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const filters = pages.flatMap((p, i) => (p.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(p.name.replace(/'/g, "''"))}'!${p.filter.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${x(p.name.replace(/'/g, "''"))}'!$1:$1</definedName>`] : []));
  files["xl/workbook.xml"] = `${HEAD}<workbook xmlns="${NS.s}" xmlns:r="${NS.r}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="17000"/></bookViews><sheets>${pages.map((p, i) => `<sheet name="${x(p.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${filters.length ? `<definedNames>${filters.join("")}</definedNames>` : ""}</workbook>`;
  files["xl/_rels/workbook.xml.rels"] = rels([...pages.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`] as [string, string, string]), [`rId${pages.length + 1}`, "styles", "styles.xml"], [`rId${pages.length + 2}`, "theme", "theme/theme1.xml"]]);
  return pack(files);
}

/** The small workbook behind a chart on a slide, which opens with "Edit data". */
export function chartData(b: Block, currency: string, at: Date): Uint8Array {
  const g = grid(b), format = numberFormat(b.unit, currency);
  return workbook([{ name: "Data", widths: [34, ...g.heads.map(() => 16)], rows: [{ cells: Object.fromEntries([g.first, ...g.heads].map((h, i) => [i, { v: h, s: { bold: true } }])) }, ...g.rows.map(r => ({ cells: { 0: { v: r.label }, ...Object.fromEntries(r.values.map((v, i) => [i + 1, { v: stored(v, b.unit), s: { format } }])) } }))] }], b.title, at);
}

const HEADER: Style = { bold: true, colour: C.white, fill: C.brand };
export function reportWorkbook(r: Report): Uint8Array {
  const title = `${r.company} analytics`, top = (name: string): Page["rows"] => [{ cells: {}, height: 8 }, { cells: { 1: { v: name, s: { size: 20, bold: true, colour: C.ink } } }, height: 30 }, { cells: { 1: { v: [heading(r), narrowed(r)].filter(Boolean).join("  ·  "), s: { colour: C.quiet } } } }];
  const pages: Page[] = [];

  // The summary: what stands out, then every figure against the stretch before.
  const rows = top(title), merges: string[] = [];
  const across = (v: string, s: Style, height?: number) => { rows.push({ cells: { 1: { v, s }, ...Object.fromEntries([2, 3, 4, 5].map(i => [i, { v: null, s }])) }, height }); merges.push(`B${rows.length}:F${rows.length}`); };
  if (r.points.length) { rows.push({ cells: {} }); across("Worth knowing", { bold: true, size: 13, colour: C.ink, fill: C.soft }, 24); for (const p of r.points) across(`•  ${p}`, { fill: C.soft }, 20); }
  for (const s of r.sections) {
    rows.push({ cells: {} }, { cells: Object.fromEntries([s.label, "This period", "The period before", "Change", "About"].map((v, i) => [i + 1, { v, s: { ...HEADER, ...(i === 1 || i === 2 ? { align: "right" as const } : i === 3 ? { align: "left" as const, indent: 2 } : {}) } }])), height: 22 });
    for (const f of s.figures) {
      const c = change(f), line: Style = { under: true }, number: Style = { under: true, format: f.unit === "days" ? '0.0 "days"' : numberFormat(f.unit, r.currency), align: "right" };
      rows.push({ cells: { 1: { v: f.label, s: line }, 2: { v: stored(f.value, f.unit), s: { ...number, bold: true, colour: C.ink } }, 3: { v: stored(f.before ?? null, f.unit), s: number }, 4: { v: c?.text ?? null, s: { ...line, align: "left", indent: 2, colour: c?.good == null ? C.text : c.good ? C.good : C.bad } }, 5: { v: f.note ?? null, s: { ...line, colour: C.quiet } } }, height: 19 });
    }
  }
  if (leftOut(r)) rows.push({ cells: {} }, { cells: { 1: { v: leftOut(r), s: { colour: C.quiet } } } });
  pages.push({ name: "Summary", widths: [2, 34, 20, 20, 22, 34], rows, merges, wide: false });

  for (const s of r.sections) {
    const rows = top(s.label), charts: Page["charts"] = [];
    if (!s.blocks.length) rows.push({ cells: {} }, { cells: { 1: { v: s.empty } } });
    for (const b of s.blocks) {
      const g = grid(b), format = numberFormat(b.unit, r.currency), heads = [...g.heads, ...(g.notes ? [g.notes] : [])], peak = Math.max(...g.rows.flatMap(x => x.values.map(v => v ?? 0)), 1);
      rows.push({ cells: {} }, { cells: { 1: { v: b.title, s: { bold: true, size: 14, colour: C.ink } } }, height: 22 }, { cells: { 1: { v: b.what, s: { colour: C.quiet } } } });
      rows.push({ cells: { 1: { v: g.first || null, s: HEADER }, ...Object.fromEntries(heads.map((h, i) => [i + 2, { v: h, s: { ...HEADER, align: "right" as const } }])) }, height: 20 });
      const start = rows.length + 1;
      for (const row of g.rows) rows.push({ height: 18, cells: { 1: { v: row.label, s: { under: true } }, ...Object.fromEntries(row.values.map((v, i) => { const step = heatStep(v ?? 0, peak); return [i + 2, { v: stored(v, b.unit), s: { format, align: "right" as const, under: true, ...(b.kind === "heat" && { fill: HEAT[step], colour: step > 3 ? C.white : step ? C.ink : C.quiet }) } }]; })), ...(g.notes && { [row.values.length + 2]: { v: row.note?.match(/^\d+%$/) ? Number(row.note.slice(0, -1)) / 100 : row.note ?? null, s: { under: true, align: "right" as const, colour: C.quiet, ...(row.note?.match(/^\d+%$/) && { format: "0%" }) } } }) } });
      if (b.kind !== "heat") {
        const from = start - 2, tall = Math.max(15, b.kind === "bars" ? Math.ceil(g.rows.length * 1.5) : 0);
        charts.push({ xml: sheet => chartXml(b, r.currency, { sheet, column: 1, row: start }), from: [5, from], to: [12, from + tall], words: `${b.title}. ${b.what}.` });
        while (rows.length < from + tall) rows.push({ cells: {} });
      }
    }
    pages.push({ name: s.label, widths: [2, 38, ...Array(12).fill(17)], rows, charts });
  }

  for (const s of r.sheets) {
    const wide = s.columns.map((c, i) => Math.min(44, Math.max(c.label.length + 5, ...s.rows.slice(0, 500).map(row => (c.kind === "text" ? String(row[i] ?? "").length + 2 : 14)))));
    const currency = s.columns.findIndex(c => c.label === "Currency");
    pages.push({
      name: `${s.name.replace(/s$/, "")} list`, widths: wide, freeze: 1, filter: `A1:${letter(s.columns.length - 1)}${s.rows.length + 1}`,
      rows: [{ height: 22, cells: Object.fromEntries(s.columns.map((c, i) => [i, { v: c.label, s: { ...HEADER, ...(c.kind === "money" ? { align: "right" as const } : {}) } }])) }, ...s.rows.map(row => ({ cells: Object.fromEntries(row.map((v, i) => [i, { v, ...(s.columns[i].kind === "money" && { s: { format: numberFormat("money", s.columns[i].currency ?? String(row[currency] ?? r.currency), true), align: "right" as const } }) }])) }))],
    });
  }
  return workbook(pages, title, r.madeAt);
}
