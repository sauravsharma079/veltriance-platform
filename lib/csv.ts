// Reads and writes spreadsheets saved as CSV. No database, so the browser can use it too.

export type CsvRow = { /** The row's number in the spreadsheet, so people can find it. */ line: number; cells: Record<string, string> };

/** Copes with quotes, commas and line breaks inside a cell, and with the semicolons and tabs some countries' Excel uses. */
export function parseCsv(input: string): { headers: string[]; rows: CsvRow[] } {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), top = text.split("\n", 1)[0];
  const count = (c: string) => top.split(c).length, sep = [",", ";", "\t"].reduce((a, b) => (count(b) > count(a) ? b : a));
  const table: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === sep || c === "\n") { table.at(-1)!.push(cell.trim()); cell = ""; if (c === "\n") table.push([]); }
    else cell += c;
  }
  table.at(-1)!.push(cell.trim());
  const [headers, ...rest] = table;
  return { headers: headers.filter(Boolean), rows: rest.map((r, i) => ({ line: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, r[j] ?? ""]).filter(([h]) => h)) })).filter(r => Object.values(r.cells).some(Boolean)) };
}

export const toCsv = (rows: string[][]) => rows.map(r => r.map(c => (/[",;\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n");
