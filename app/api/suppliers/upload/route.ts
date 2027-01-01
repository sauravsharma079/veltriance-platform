import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failed } from "@/lib/api-error";
import { orgAccess } from "@/lib/org-access";
import { checkAgainstFile, MAX_ROWS, readHeadings, submitUpload } from "@/lib/supplier-upload";

export const maxDuration = 60;

const schema = z.object({ fileName: z.string().trim().min(1).max(200), headers: z.array(z.string().max(200)).max(200), rows: z.array(z.object({ line: z.number().int(), cells: z.record(z.string(), z.string().max(5000)) })).min(1).max(MAX_ROWS), submit: z.boolean().default(false) });

/** Checks a list of suppliers. With `submit`, also sends the new ones to a colleague to approve. Adds nobody. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["PROCUREMENT", "ADMIN"] });
  if ("error" in a) return a.error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: `I couldn't use that file. It needs a heading row and between 1 and ${MAX_ROWS.toLocaleString("en")} suppliers, with nothing very long in any cell.` }, { status: 422 });
  const { fileName, headers, rows, submit } = p.data, heads = readHeadings(headers);
  if (!heads.hasName) return NextResponse.json({ error: 'There\'s no "name" column. The first row has to be headings, and one of them has to be "name".' }, { status: 422 });
  try {
    const checked = await checkAgainstFile(a.org.id, rows);
    if (!submit) return NextResponse.json({ ...heads, rows: checked.map(({ line, name, result, why, row }) => ({ line, name, result, why, ...(result === "site" && { site: row!.site, of: row!.siteOf }) })) });
    const r = await submitUpload({ org: a.org, actor: a.profile, fileName, checked, origin: new URL(req.url).origin });
    return r.ok === false ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r.value, { status: 201 });
  } catch (e) { return failed("suppliers/upload POST", e); }
}
