import { prisma } from "@/lib/prisma";
import { accountText, billedBy, payee, type Account, type Details, type Payee } from "@/lib/site-bank";
import { bankAccount } from "@/lib/supplier-rules";

const BANK = { country: true, holder: true, bankName: true, number: true, routing: true, swift: true } as const;

/** Where one supplier's invoices can be paid, and how each account is made up. Numbers stay on the server unless someone asks to see one. */
export async function payBook(supplierId: string) {
  const s = await prisma.supplier.findUniqueOrThrow({
    where: { id: supplierId },
    select: {
      bankName: true, bankAccountNumber: true, bankRoutingNumber: true,
      onboardingProfile: { select: { bankName: true, accountNumber: true, iban: true, ifscCode: true, routingNumber: true, bsb: true, swiftCode: true, beneficiaryName: true } },
      sites: { orderBy: [{ isMain: "desc" }, { name: "asc" }], select: { id: true, name: true, isMain: true, takesOrders: true, getsPaid: true, active: true, bankAccounts: { where: { status: { in: ["WAITING", "APPROVED"] } }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, ...BANK } } } },
    },
  });
  const own = bankAccount(s, s.onboardingProfile), main: Account | null = own && { id: "main", text: accountText(own) };
  const sites = s.sites.map(({ bankAccounts, ...x }) => { const a = bankAccounts.find(b => b.status === "APPROVED"); return { ...x, approved: a ? { id: a.id, text: accountText(a) } : null, details: (a ?? null) as Details | null, waiting: bankAccounts.some(b => b.status === "WAITING") }; });
  const find = (id: string | null | undefined) => sites.find(x => x.id === id) ?? null;
  return {
    sites,
    /** The site an invoice is from: the one it says, otherwise the one that bills for the site that had the order. */
    from: (siteId: string | null | undefined, orderSiteId: string | null | undefined) => find(siteId) ?? billedBy(sites, orderSiteId),
    to: (siteId: string | null | undefined): Payee => payee(main, find(siteId)),
    /** All of it, for someone about to pay. */
    full: (siteId: string | null | undefined): [string, string][] | Details | null => {
      const site = find(siteId), p = payee(main, site);
      if (p.kind !== "account") return null;
      if (p.account.id !== "main") return site!.details;
      const x = s.onboardingProfile;
      return ([["Account holder", own!.holder], ["Bank name", own!.name], [x?.iban ? "IBAN" : "Account number", own!.number], ["Bank code", own!.routing], ["SWIFT/BIC", x?.swiftCode && x.swiftCode !== own!.routing ? x.swiftCode : null]] as [string, string | null][]).filter((r): r is [string, string] => !!r[1]);
    },
  };
}
export const sameAccount = (a: Payee, b: Payee) => a.kind === b.kind && (a.kind !== "account" || b.kind !== "account" || a.account.id === b.account.id) && (a.kind !== "hold" || b.kind !== "hold" || a.site === b.site);
