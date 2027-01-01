import { change, say } from "@/lib/analytics/build";
import { C, grid, HEAT, heading, heatStep, leftOut, narrowed } from "@/lib/analytics/look";
import { chartXml, HEAD, NS, opening, pack, rels, theme, x, type Files } from "@/lib/analytics/office";
import type { Block, Figure, Report } from "@/lib/analytics/types";
import { chartData } from "@/lib/analytics/xlsx";

// The PowerPoint slides: a cover, the key figures, then two charts a slide. Charts are PowerPoint's own, so they can be edited.

const E = (inches: number) => Math.round(inches * 914_400), W = 13.333, H = 7.5, EDGE = 0.6;
type Run = { t: string; size?: number; bold?: boolean; colour?: string };
type Box = { x: number; y: number; w: number; h: number };
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const solid = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const spot = (b: Box) => `<a:off x="${E(b.x)}" y="${E(b.y)}"/><a:ext cx="${E(b.w)}" cy="${E(b.h)}"/>`;
const run = (r: Run) => `<a:r><a:rPr lang="en-GB" sz="${(r.size ?? 12) * 100}"${r.bold ? ' b="1"' : ""} dirty="0">${solid(r.colour ?? C.text)}</a:rPr><a:t>${x(r.t)}</a:t></a:r>`;
const para = (runs: Run[], o: { align?: "r" | "ctr"; gap?: number; dot?: boolean } = {}) => `<a:p><a:pPr${o.dot ? ' marL="171450" indent="-171450"' : ""}${o.align ? ` algn="${o.align}"` : ""}>${o.gap ? `<a:spcBef><a:spcPts val="${o.gap * 100}"/></a:spcBef>` : ""}${o.dot ? `<a:buClr><a:srgbClr val="${C.brand}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` : "<a:buNone/>"}</a:pPr>${runs.map(run).join("")}</a:p>`;

/** One slide being drawn. It numbers its own shapes and remembers which files it needs. */
class Slide {
  private n = 1; private shapes: string[] = []; links: [string, string, string][] = [["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]];
  constructor(private back = C.white as string) {}
  title(t: string, b: Box, size = 26) { this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.n}" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm>${spot(b)}</a:xfrm></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/>${para([{ t, size, bold: true, colour: C.ink }])}</p:txBody></p:sp>`); return this; }
  text(paras: string[], b: Box, name = "Text", anchor = "t") { this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.n}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${spot(b)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"/><a:lstStyle/>${paras.join("")}</p:txBody></p:sp>`); return this; }
  card(b: Box, fill: string, line?: string) { this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.n}" name="Panel"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${spot(b)}</a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round((0.09 / Math.min(b.w, b.h)) * 100_000)}"/></a:avLst></a:prstGeom>${solid(fill)}<a:ln${line ? ` w="9525">${solid(line)}` : "><a:noFill/>"}</a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>`); return this; }
  picture(file: string, b: Box) { const id = `rId${this.links.length + 1}`; this.links.push([id, "image", `../media/${file}`]); this.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${++this.n}" name="Picture" descr="A quiet harbour with a container ship"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm>${spot(b)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`); return this; }
  private frame(b: Box, name: string, words: string, inner: string) { this.shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++this.n}" name="${name}" descr="${x(words)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${spot(b)}</p:xfrm><a:graphic>${inner}</a:graphic></p:graphicFrame>`); return this; }
  chart(n: number, b: Box, words: string) { const id = `rId${this.links.length + 1}`; this.links.push([id, "chart", `../charts/chart${n}.xml`]); return this.frame(b, "Chart", words, `<a:graphicData uri="${NS.c}"><c:chart xmlns:c="${NS.c}" r:id="${id}"/></a:graphicData>`); }
  table(b: Box, widths: number[], rows: { t: string; fill?: string; colour?: string; align?: "ctr" | "r"; bold?: boolean }[][], words: string) {
    const h = b.h / rows.length, edge = ["L", "R", "T", "B"].map(s => `<a:ln${s} w="19050">${solid(C.white)}</a:ln${s}>`).join("");
    return this.frame(b, "Table", words, `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${widths.map(w => `<a:gridCol w="${E(w)}"/>`).join("")}</a:tblGrid>${rows.map(r => `<a:tr h="${E(h)}">${r.map(c => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para([{ t: c.t, size: 11, colour: c.colour, bold: c.bold }], { align: c.align })}</a:txBody><a:tcPr marL="45720" marR="45720" marT="0" marB="0" anchor="ctr">${edge}${c.fill ? solid(c.fill) : "<a:noFill/>"}</a:tcPr></a:tc>`).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData>`);
  }
  foot(left: string) { this.text([para([{ t: left, size: 9, colour: C.quiet }])], { x: EDGE, y: 7.05, w: 9, h: 0.22 }, "Footer"); this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.n}" name="Slide number"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${spot({ x: W - EDGE - 1, y: 7.05, w: 1, h: 0.22 })}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/><a:p><a:pPr algn="r"/><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB" sz="900">${solid(C.quiet)}</a:rPr><a:t>‹#›</a:t></a:fld></a:p></p:txBody></p:sp>`); return this; }
  xml() { return `${HEAD}<p:sld xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:cSld><p:bg><p:bgPr>${solid(this.back)}<a:effectLst/></p:bgPr></p:bg>${tree(this.shapes.join(""))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`; }
}
const tree = (shapes: string) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`;

function tiles(s: Slide, r: Report, figures: Figure[], area: Box, columns: number) {
  const gap = 0.18, rows = Math.ceil(figures.length / columns), w = (area.w - gap * (columns - 1)) / columns, h = (area.h - gap * (rows - 1)) / rows, small = h < 1.3;
  figures.forEach((f, i) => {
    const b = { x: area.x + (i % columns) * (w + gap), y: area.y + Math.floor(i / columns) * (h + gap), w, h }, c = change(f);
    const under: Run[] = [...(c ? [{ t: `${c.up ? "▲" : "▼"} ${c.text}`, size: 10, bold: true, colour: c.good === null ? C.text : c.good ? C.good : C.bad }] : []), ...(f.note ? [{ t: `${c ? "   " : ""}${cut(f.note, 34)}`, size: 10, colour: C.quiet }] : [])];
    s.card(b, C.white, C.line).text([para([{ t: f.label, size: 11, colour: C.quiet }]), para([{ t: say(f.value, f.unit, r.currency), size: small ? 20 : 26, bold: true, colour: C.ink }], { gap: small ? 1 : 4 }), ...(under.length ? [para(under, { gap: small ? 1 : 4 })] : [])], { x: b.x + 0.18, y: b.y, w: b.w - 0.3, h: b.h }, "Figure", "ctr");
  });
}

/** Two columns a slide. Charts with only a few bars share a column, except where the figures already take the top. */
function arrange(blocks: Block[], strip: boolean): Block[][][] {
  const pages: Block[][][] = [], little = (b: Block) => (b.kind === "bars" || b.kind === "parts") && b.rows.length <= 4;
  for (const b of blocks) {
    const page = pages.at(-1), column = page?.at(-1);
    if (column?.length === 1 && little(b) && little(column[0]) && !(strip && pages.length === 1)) column.push(b);
    else if (page && page.length < 2) page.push([b]);
    else pages.push([[b]]);
  }
  return pages;
}

export function reportSlides(r: Report, cover: Uint8Array): Uint8Array {
  const title = `${r.company} analytics`, files: Files = { ...opening("ppt/presentation.xml", "Microsoft Office PowerPoint", title, r.madeAt), "ppt/theme/theme1.xml": theme(), "ppt/media/cover.jpg": cover }, slides: Slide[] = [], foot = `${title}  ·  ${heading(r)}${r.filters.length ? `  ·  ${narrowed(r)}` : ""}`;
  let charts = 0;
  const art = (W * 460) / 1440;
  slides.push(new Slide(C.sky).picture("cover.jpg", { x: 0, y: H - art, w: W, h: art }).text([para([{ t: r.company, size: 18, colour: C.brand, bold: true }])], { x: 0.9, y: 0.95, w: 11, h: 0.4 }, "Company").title("Spending and buying", { x: 0.9, y: 1.4, w: 11, h: 0.95 }, 44)
    .text([para([{ t: heading(r), size: 18, colour: C.text }]), ...(r.filters.length ? [para([{ t: narrowed(r), size: 14, colour: C.text }], { gap: 6 })] : [])], { x: 0.9, y: 2.4, w: 11, h: 0.9 }, "Period"));

  const draw = (s: Slide, b: Block, area: Box) => {
    s.text([para([{ t: cut(b.title, area.w > 8 ? 110 : 62), size: 15, bold: true, colour: C.ink }]), para([{ t: b.what, size: 11, colour: C.quiet }], { gap: 2 })], { ...area, h: 0.62 }, "Finding");
    const body = { ...area, y: area.y + 0.74, h: area.h - 0.74 }, words = `${b.title}. ${b.what}.`;
    if (b.kind !== "heat") {
      const n = ++charts, at = { sheet: "Data", column: 0, row: 2 };
      files[`ppt/charts/chart${n}.xml`] = chartXml(b, r.currency, at, 1100, "rId1"); files[`ppt/charts/_rels/chart${n}.xml.rels`] = rels([["rId1", "package", `../embeddings/data${n}.xlsx`]]); files[`ppt/embeddings/data${n}.xlsx`] = chartData(b, r.currency, r.madeAt);
      // A few bars stretched over a tall slide look clumsy, so they only take the height they need.
      const need = b.kind === "bars" || b.kind === "parts" ? Math.max(1.4, grid(b).rows.length * 0.52) : body.h;
      return void s.chart(n, { ...body, h: Math.min(body.h, need) }, words);
    }
    const peak = Math.max(...b.rows.flatMap(x => x.values), 1), first = 2.3, each = (body.w - first) / b.columns.length;
    s.table({ ...body, h: Math.min(body.h, (b.rows.length + 1) * 0.5) }, [first, ...b.columns.map(() => each)], [[{ t: "" }, ...b.columns.map(c => ({ t: c, align: "ctr" as const, colour: C.quiet }))], ...b.rows.map(x => [{ t: cut(x.label, 30) }, ...x.values.map(v => { const k = heatStep(v, peak); return { t: v ? say(v, b.unit, r.currency) : "–", align: "ctr" as const, fill: HEAT[k], colour: k > 3 ? C.white : k ? C.ink : C.quiet }; })])], words);
  };

  r.sections.forEach((sec, i) => {
    const wide = W - EDGE * 2, head = { x: EDGE, y: 0.45, w: wide, h: 0.5 };
    if (i === 0) {
      const s = new Slide().title("Key figures", head), side = r.points.length ? 4.2 : 0;
      if (side) s.card({ x: EDGE, y: 1.25, w: side, h: 5.4 }, C.soft).text([para([{ t: "Worth knowing", size: 15, bold: true, colour: C.ink }]), ...r.points.map(p => para([{ t: p, size: 14 }], { gap: 12, dot: true }))], { x: EDGE + 0.3, y: 1.55, w: side - 0.6, h: 4.8 }, "Worth knowing");
      tiles(s, r, sec.figures, { x: EDGE + (side ? side + 0.25 : 0), y: 1.25, w: wide - (side ? side + 0.25 : 0), h: 5.4 }, 2);
      slides.push(s.foot(foot));
    }
    const heats = sec.blocks.filter(b => b.kind === "heat"), rest = sec.blocks.filter(b => b.kind !== "heat"), pages: Block[][][] = [...heats.map(b => [[b]]), ...arrange(rest, i > 0 && !heats.length)];
    if (!pages.length) { if (i) { const s = new Slide().title(sec.label, head); tiles(s, r, sec.figures, { x: EDGE, y: 1.15, w: wide, h: 1.12 }, 4); slides.push(s.text([para([{ t: sec.empty, size: 14, colour: C.quiet }])], { x: EDGE, y: 2.8, w: wide, h: 0.5 }).foot(foot)); } return; }
    pages.forEach((columns, k) => {
      const s = new Slide().title(k ? `${sec.label}, continued` : sec.label, head), strip = k === 0 && i > 0;
      if (strip) tiles(s, r, sec.figures, { x: EDGE, y: 1.15, w: wide, h: 1.12 }, Math.max(4, sec.figures.length));
      const y = strip ? 2.6 : 1.3, h = 6.8 - y, half = (wide - 0.6) / 2;
      const each = (h - 0.3) / 2;
      columns.forEach((list, n) => list.forEach((b, j) => draw(s, b, { x: EDGE + n * (half + 0.6), y: y + j * (each + 0.3), w: columns.length === 1 ? wide : half, h: list.length > 1 ? each : h })));
      slides.push(s.foot(foot));
    });
  });
  if (leftOut(r)) slides[1].text([para([{ t: leftOut(r), size: 10, colour: C.quiet }])], { x: EDGE, y: 6.75, w: 10, h: 0.25 }, "Note");

  slides.forEach((s, i) => { files[`ppt/slides/slide${i + 1}.xml`] = s.xml(); files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels(s.links); });
  const map = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>', holder = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm>${spot({ x: EDGE, y: 0.45, w: W - EDGE * 2, h: 0.5 })}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>`;
  const level = (tag: string, size: number) => `<p:${tag}><a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="${size}" b="${tag === "titleStyle" ? 1 : 0}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:${tag}>`;
  files["ppt/slideMasters/slideMaster1.xml"] = `${HEAD}<p:sldMaster xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:cSld><p:bg><p:bgPr>${solid(C.white)}<a:effectLst/></p:bgPr></p:bg>${tree(holder)}</p:cSld>${map}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles>${level("titleStyle", 2600)}${level("bodyStyle", 1400)}${level("otherStyle", 1200)}</p:txStyles></p:sldMaster>`;
  files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]);
  files["ppt/slideLayouts/slideLayout1.xml"] = `${HEAD}<p:sldLayout xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}" type="titleOnly" preserve="1"><p:cSld name="Title only">${tree(holder)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]);
  files["ppt/presentation.xml"] = `${HEAD}<p:presentation xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${E(W)}" cy="${E(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  files["ppt/_rels/presentation.xml.rels"] = rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...slides.map((_, i) => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`] as [string, string, string])]);
  return pack(files);
}
