import { strToU8, zipSync } from "fflate";
import { C, grid, numberFormat, seriesColour, SHADES, stored } from "@/lib/analytics/look";
import type { Block } from "@/lib/analytics/types";

// What Excel and PowerPoint files have in common: they're zip files of XML, and a chart is written the same way in both.

export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const NS = { r: REL, a: "http://schemas.openxmlformats.org/drawingml/2006/main", c: "http://schemas.openxmlformats.org/drawingml/2006/chart", p: "http://schemas.openxmlformats.org/presentationml/2006/main", s: "http://schemas.openxmlformats.org/spreadsheetml/2006/main" };
/** Text made safe for XML. Characters XML can't hold at all are dropped, or Office calls the file damaged. */
export const x = (v: unknown) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Files = Record<string, string | Uint8Array>;
const TYPES: [RegExp, string][] = [
  [/^xl\/workbook\.xml$/, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"], [/^xl\/worksheets\//, "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"], [/^xl\/styles\.xml$/, "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"],
  [/\/charts\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"], [/\/drawings\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.drawing+xml"], [/\/theme\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.theme+xml"],
  [/^ppt\/presentation\.xml$/, "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"], [/^ppt\/slides\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"], [/^ppt\/slideLayouts\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"], [/^ppt\/slideMasters\/[^/]+\.xml$/, "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"],
  [/^docProps\/core\.xml$/, "application/vnd.openxmlformats-package.core-properties+xml"], [/^docProps\/app\.xml$/, "application/vnd.openxmlformats-officedocument.extended-properties+xml"],
];
/** The finished file, with the list of contents Office asks for. */
export function pack(files: Files): Uint8Array {
  const parts = Object.keys(files).filter(f => !f.includes("_rels/")).flatMap(f => { const t = TYPES.find(([is]) => is.test(f)); return t ? [`<Override PartName="/${f}" ContentType="${t[1]}"/>`] : []; });
  const all: Files = { "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>${parts.join("")}</Types>`, ...files };
  return zipSync(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])), { level: 6 });
}
export const rels = (list: [id: string, type: string, target: string][]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${to}"/>`).join("")}</Relationships>`;
/** The parts every Office file starts with. */
export const opening = (main: string, app: string, title: string, at: Date): Files => ({
  "_rels/.rels": rels([["rId1", "officeDocument", main], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", "extended-properties", "docProps/app.xml"]]),
  "docProps/core.xml": `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>Ocriwa</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${at.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`,
  "docProps/app.xml": `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${app}</Application></Properties>`,
});
/** Our colours, offered in Office's own colour menu, so anything added later matches. */
export function theme(): string {
  const c = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`, font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>', fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', line = `<a:ln w="9525">${fill}</a:ln>`, effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return `${HEAD}<a:theme xmlns:a="${NS.a}" name="Ocriwa"><a:themeElements><a:clrScheme name="Ocriwa">${c("dk1", C.ink)}${c("lt1", C.white)}${c("dk2", C.text)}${c("lt2", C.soft)}${c("accent1", C.ordered)}${c("accent2", C.asked)}${c("accent3", C.pale)}${c("accent4", C.good)}${c("accent5", C.waiting)}${c("accent6", C.bad)}${c("hlink", C.brand)}${c("folHlink", C.brand)}</a:clrScheme><a:fontScheme name="Ocriwa"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Ocriwa"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

export const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
type Place = { /** The sheet, the column its names are in and the row the first one is on. */ sheet: string; column: number; row: number };

/** A real chart, which can be edited, recoloured and copied. Its numbers stay tied to the cells they came from. */
export function chartXml(b: Exclude<Block, { kind: "heat" }>, currency: string, at: Place, size = 1000, data?: string): string {
  const g = grid(b), n = g.rows.length, fmt = x(numberFormat(b.unit, currency)), lying = b.kind === "bars" || b.kind === "parts", line = b.kind === "lines", sheet = `'${at.sheet.replace(/'/g, "''")}'`;
  const ref = (col: number, from = at.row, to = at.row + n - 1) => x(`${sheet}!$${letter(col)}$${from}${from === to ? "" : `:$${letter(col)}$${to}`}`);
  const text = (colour: string, s = size) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${s}"><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr>`;
  const solid = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`, none = "<a:ln><a:noFill/></a:ln>";
  const labels = (on: boolean) => on ? `<c:dLbls><c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:spPr><a:noFill/>${none}</c:spPr>${text(C.text)}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` : "";
  const alone = b.kind === "columns" && b.series.length === 1;
  const series = g.heads.map((h, i) => {
    const colour = seriesColour(b, i), points = b.kind === "parts" ? b.rows.map((r, k) => `<c:dPt><c:idx val="${k}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${solid(SHADES[r.shade])}</c:spPr></c:dPt>`).join("") : "";
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${ref(at.column + 1 + i, at.row - 1, at.row - 1)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${x(h)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
      + (line ? `<c:spPr><a:ln w="28575" cap="rnd">${solid(colour)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` : `<c:spPr>${solid(colour)}</c:spPr><c:invertIfNegative val="0"/>${points}${labels(lying || alone)}`)
      + `<c:cat><c:strRef><c:f>${ref(at.column)}</c:f><c:strCache><c:ptCount val="${n}"/>${g.rows.map((r, k) => `<c:pt idx="${k}"><c:v>${x(r.label)}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat>`
      + `<c:val><c:numRef><c:f>${ref(at.column + 1 + i)}</c:f><c:numCache><c:formatCode>${fmt}</c:formatCode><c:ptCount val="${n}"/>${g.rows.map((r, k) => (r.values[i] == null ? "" : `<c:pt idx="${k}"><c:v>${stored(r.values[i], b.unit)}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef></c:val>${line ? '<c:smooth val="0"/>' : ""}</c:ser>`;
  }).join("");
  const plot = line ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>` : `<c:barChart><c:barDir val="${lying ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="${lying ? 45 : 60}"/><c:overlap val="${g.heads.length > 1 ? -5 : 0}"/><c:axId val="111"/><c:axId val="222"/></c:barChart>`;
  const skip = Math.ceil(n / 9), names = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${lying ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${lying ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${solid("D1D5DB")}</a:ln></c:spPr>${text(C.text)}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="60"/>${line ? `<c:tickLblSkip val="${skip}"/>` : ""}<c:noMultiLvlLbl val="1"/></c:catAx>`;
  const hidden = lying || alone, amounts = `<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/>${b.unit === "percent" ? '<c:max val="1"/>' : ""}<c:min val="0"/></c:scaling><c:delete val="${hidden ? 1 : 0}"/><c:axPos val="${lying ? "t" : "l"}"/>${hidden ? "" : `<c:majorGridlines><c:spPr><a:ln w="6350">${solid(C.line)}</a:ln></c:spPr></c:majorGridlines>`}<c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${none}</c:spPr>${text(C.quiet)}<c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const legend = g.heads.length > 1 ? `<c:legend><c:legendPos val="t"/><c:overlay val="0"/>${text(C.text)}</c:legend>` : "";
  return `${HEAD}<c:chartSpace xmlns:c="${NS.c}" xmlns:a="${NS.a}" xmlns:r="${NS.r}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}${names}${amounts}<c:spPr><a:noFill/></c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/>${none}</c:spPr>${text(C.text)}${data ? `<c:externalData r:id="${data}"><c:autoUpdate val="0"/></c:externalData>` : ""}</c:chartSpace>`;
}
