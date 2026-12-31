import { ChangeCode } from "@/components/AccountCode";
import { Heading } from "@/components/RecordPage";
import { codesOf, oneCode, readCode, withCodes, type CodeChart, type Coded } from "@/lib/account-codes";

type Line = Coded & { id: string; description: string };
/** Where the spending is booked. The same on a request, its order and the invoice. */
export function AccountCodeSection({ on, id, charts: all, lines, chartId, canChange }: { on: "request" | "order" | "invoice"; id: string; /** Including any no longer offered. */ charts: CodeChart[]; lines: Line[]; /** The chart of the whole record, for items from before each had its own. */ chartId?: string | null; canChange: boolean }) {
  const offered = all.filter(c => c.active), items = lines.map(l => withCodes(all, l, chartId) ?? l), texts = items.map(l => readCode(all, l)), one = oneCode(texts), any = texts.some(Boolean);
  if (!any && offered.length === 0) return null;
  const chart = (name: string | null) => (all.length > 1 && name ? ` (${name})` : "");
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
        <Heading>Account code</Heading>
        {canChange && offered.length > 0 && <ChangeCode on={on} id={id} charts={offered} items={items.map(l => ({ id: l.id, description: l.description, chartId: l.glCoaId ?? chartId ?? null, codes: codesOf(l) }))}
          follows={on === "request" ? "Its orders, and their invoices that haven't been paid, change with it." : on === "order" ? "Its invoices that haven't been paid change with it." : null} />}
      </div>
      {one ? <p className="mt-1 break-words text-sm text-gray-900">{one.words}{one.codes !== one.words && <span className="block text-gray-500">{one.codes}{chart(one.chart)}</span>}</p>
        : any ? <ul className="mt-2 space-y-2">{items.map((l, i) => <li key={l.id} className="break-words text-sm text-gray-900">{l.description}<span className="block text-gray-500">{texts[i] ? `${texts[i].words}${texts[i].codes !== texts[i].words ? ` (${texts[i].codes})` : ""}${chart(texts[i].chart)}` : "No account code"}</span></li>)}</ul>
        : <p className="mt-1 text-sm text-gray-600">Not coded yet.</p>}
    </section>
  );
}
