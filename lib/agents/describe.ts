// What an agent's action says to a person. No database, so pages and emails can share it.

export type Described = { title: string; body?: string; note?: string; long?: string; href?: string; open?: string; approve: string; reject: string };
const s = (v: unknown) => (typeof v === "string" ? v : "");

export function describeAction(a: { tool: string; input: unknown; rationale?: string | null }): Described {
  const i = (a.input ?? {}) as Record<string, unknown>;
  const base = { approve: "Approve", reject: "Don't do it" };
  const contract = { href: `/dashboard/contracts/${s(i.contractId)}`, open: "Open the contract" }, supplier = { href: `/dashboard/suppliers/${s(i.supplierId)}`, open: "Open the supplier" }, invoice = { href: `/dashboard/invoices/${s(i.invoiceId)}`, open: "Open the invoice" };
  switch (a.tool) {
    case "send_vendor_onboarding_link": return { ...base, ...supplier, approve: "Send it", title: `Email ${s(i.supplierName) || "the supplier"} their onboarding link`, body: s(i.note) || undefined, note: "It lists what they still need to provide. Any earlier link stops working." };
    case "save_onboarding_recommendation": return { ...base, ...supplier, title: `Advice on ${s(i.supplierName) || "a supplier"}: ${({ approve: "approve", request_changes: "ask for changes", investigate: "look closer first" } as Record<string, string>)[s(i.decision)] ?? "see reasoning"}`, body: s(i.reasoning) };
    case "send_supplier_message": return { ...base, ...supplier, approve: "Send it", title: `Email a supplier: ${s(i.subject)}`, body: s(i.body) };
    case "chase_order": return { ...base, approve: "Send it", title: `Email ${s(i.supplierName)}: ${s(i.subject)}`, body: s(i.body), href: `/dashboard/purchase-orders/${s(i.orderId)}`, open: "Open the order" };
    case "ask_about_invoice": return { ...base, ...invoice, approve: "Send it", title: `Email ${s(i.personName)}: ${s(i.subject)}`, body: s(i.body) };
    case "return_invoice": return { ...base, ...invoice, approve: "Return it", reject: "Keep it", title: `Return invoice ${s(i.invoiceNumber)} to ${s(i.supplierName)}`, body: s(i.reason), note: "They're told why and can send a corrected one." };
    case "award_bid": return { ...base, approve: "Award it", reject: "Not this one", title: `Award ${s(i.eventTitle)} to ${s(i.supplierName)} for ${s(i.currency)} ${Number(i.amount).toLocaleString("en-IN")}`, body: s(i.reason), note: "If it came from a request, the order is raised. It's sent too, unless it costs more than was approved.", href: `/dashboard/sourcing/${s(i.eventId)}`, open: "Compare the bids" };
    case "save_evaluation": return { ...base, title: "Comparison of the bids", body: s(i.summary), href: `/dashboard/sourcing/${s(i.eventId)}`, open: "Compare the bids" };
    case "propose_items": { const items = (Array.isArray(i.items) ? i.items : []) as { description: string; quantity: number; unit?: string; specification?: string }[], questions = (Array.isArray(i.questions) ? i.questions : []) as { text: string }[]; return { ...base, title: `Items to ask quotes for: ${items.length}`, body: items.map(x => `${x.quantity}${x.unit ? ` ${x.unit}` : ""} × ${x.description}${x.specification ? `: ${x.specification}` : ""}`).join("\n") + (questions.length ? `\n\nQuestions they'd answer:\n${questions.map(q => q.text).join("\n")}` : ""), note: "Suppliers read all of this, so check the details are what you want.", href: `/dashboard/sourcing/${s(i.eventId)}`, open: "Open the request for quotes" }; }
    case "propose_invites": return { ...base, title: `Invite ${(Array.isArray(i.supplierIds) ? i.supplierIds : []).length} suppliers to quote`, body: s(i.rationale), href: `/dashboard/sourcing/${s(i.eventId)}`, open: "Open the request for quotes" };
    case "propose_revision": return { ...base, ...contract, approve: "Use this version", title: `New contract version: ${s(i.changeNote)}`, body: s(i.guidance) || undefined, note: Array.isArray(i.concede) && i.concede.length ? `This gives way on ${i.concede.join(", ")}, using the wording you'd settle for.` : undefined, long: s(i.body) };
    case "add_comment": return { ...base, ...contract, title: i.internal ? "Note for your team on a contract" : "Comment to the supplier on a contract", body: s(i.body) };
    case "flag_contract_renewal": return { ...base, ...contract, title: "Contract coming up for renewal", body: s(i.message) };
    default: return { ...base, title: s(i.subject) || a.rationale || a.tool.replace(/_/g, " "), body: s(i.body) || undefined };
  }
}
