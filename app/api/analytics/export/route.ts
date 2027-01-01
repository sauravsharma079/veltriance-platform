import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { getReport, readChoice } from "@/lib/analytics/load";
import { fileName } from "@/lib/analytics/look";
import { reportPdf } from "@/lib/analytics/pdf";
import { reportSlides } from "@/lib/analytics/pptx";
import { reportWorkbook } from "@/lib/analytics/xlsx";
import { logAudit } from "@/lib/audit";
import { activeModules } from "@/lib/licensing";
import { orgAccess } from "@/lib/org-access";

const KIND = {
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: "an Excel workbook" },
  pptx: { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", name: "PowerPoint slides" },
  pdf: { type: "application/pdf", name: "a PDF" },
} as const;
/** The fonts and the cover picture live beside the code; next.config.ts makes sure they're sent along. */
const art = (file: string) => readFile(join(process.cwd(), "lib/analytics", file));

/** The analytics report as a file, covering exactly what's on the page. */
export async function GET(req: Request) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"], module: "INTAKE_TO_PO" });
  if (a.error) return a.error;
  const q = Object.fromEntries(new URL(req.url).searchParams), format = q.format as keyof typeof KIND;
  if (!Object.hasOwn(KIND, format)) return NextResponse.json({ error: "Choose Excel, PowerPoint or PDF" }, { status: 400 });
  try {
    const { report } = await getReport(a.org, activeModules(a.org), readChoice(q));
    const file = format === "xlsx" ? reportWorkbook(report) : format === "pptx" ? reportSlides(report, await art("cover.jpg")) : await reportPdf(report, { regular: await art("fonts/NotoSans-Regular.ttf"), bold: await art("fonts/NotoSans-SemiBold.ttf"), cover: await art("cover.jpg") });
    await logAudit({ organizationId: a.org.id, userId: a.profile.id, userName: a.profile.name, action: "VIEWED", entity: "WORKSPACE", entityLabel: `the analytics report as ${KIND[format].name}` });
    return new Response(Buffer.from(file), { headers: { "Content-Type": KIND[format].type, "Content-Disposition": `attachment; filename="${fileName(report, format)}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[analytics export]", e);
    return NextResponse.json({ error: "The file couldn't be made. Please try again." }, { status: 500 });
  }
}
