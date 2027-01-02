import { AREAS, type AreaKey } from "@/lib/assistant/areas";
import type { About, RecordKind } from "@/lib/assistant/types";

// Works out what a question is about from its words. No database and no AI: what this can't place goes on to the AI, and
// when that isn't there either, the person is asked. It never decides what someone may see.

/** buy: something to purchase. how: how to do it, or what happens if. explain: what a part of the platform is. show: look it up. */
export type Act = "show" | "how" | "explain" | "buy" | "help" | "hello" | "thanks";
export type Period = "today" | "week" | "month" | "last-month" | "quarter" | "year" | "last-year";
export type Ask = {
  act: Act; area: AreaKey | null;
  ref?: { kind: RecordKind; number: string };
  /** The one they're looking at, or were just talking about. */
  record?: { kind: RecordKind; id: string };
  view?: string; mine: boolean; period?: Period;
  /** What's left once the question itself is taken away: names and things to look for. */
  words: string[];
  /** False when nothing here says what they mean. */
  sure: boolean;
};
export type Where = { page?: { kind: RecordKind; id: string } | null; last?: About | null };

// The places a supplier works from, and where their money goes. "On-site training" and a website are neither.
const SITE = /(?<!on[- ]|off[- ]|web ?)\b(sites?|branch(es)?)\b(?! (survey|visit|work|safety|engineer|manager|preparation))/;
const ACCOUNT = /\bbank (accounts?|details?)\b|\b(paid|pays?|payments?|money)\b.*\binto\b|\b(which|what|whose) accounts?\b(?! codes?).*\b(pay|paid|pays|payments?|money)\b|\bwhere (are|is|do|does|should|can) (?!(i|we)\b)[\w\s.&'-]*\b(get )?(paid|pay)\b/;
export type Topic = "sites" | "account";
/** Whether a question is about a supplier's sites, or about the account they're paid into. Pure. */
export function topicIn(text: string): Topic | null {
  const t = text.toLowerCase().replace(/[’]/g, "'");
  return ACCOUNT.test(t) || (SITE.test(t) && /\baccounts?\b(?! codes?)/.test(t)) ? "account" : SITE.test(t) ? "sites" : null;
}

const REFS: Record<string, RecordKind> = { PR: "request", REQ: "request", PO: "order", INV: "invoice", CON: "contract", RFQ: "sourcing", RFX: "sourcing" };
export const AREA_OF: Record<RecordKind, AreaKey> = { request: "requests", order: "orders", invoice: "invoices", supplier: "suppliers", sourcing: "sourcing", contract: "contracts" };

/** A record number, however it's typed: "pr 100012" is PR-100012, and "req 2026 12" is the older REQ-2026-00012. Pure. */
export function refIn(text: string): Ask["ref"] {
  const t = text.toUpperCase(), m = t.match(/\b(PR|PO|INV|CON|RFQ)[-\s#]?(1\d{5,8})\b/);
  if (m) return { kind: REFS[m[1]], number: `${m[1]}-${m[2]}` };
  const old = t.match(/\b(REQ|PO|INV|CON|RFX)[-\s#]?(20\d{2})[-\s]?(\d{1,9})\b/);
  if (old) return { kind: REFS[old[1]], number: `${old[1]}-${old[2]}-${old[3].padStart(5, "0")}` };
  const s = t.match(SUPPLIER_CODE);
  return s ? { kind: "supplier", number: `${s[1]}-${s[2]}` } : undefined;
}
/** V-100104, or the older SUP-104. */
export const SUPPLIER_CODE = /\b(SUP|V(?=-?\d{6}))-?(\d+)\b/;

// The words that belong to each area, the most telling first: "the budget for my request" is about the budget.
export const NOUNS: [AreaKey, RegExp][] = [
  ["developer", /\b(apis?|developers?|webhooks?|postman|client (id|secret)s?|access tokens?|systems? (have|has|with) access)\b/],
  ["activity", /\b(activity|audit( trail| logs?)?|change log|who (changed|deleted|edited|added|did|removed|updated)|what('s| has| have| was)? (been )?changed|history)\b/],
  ["suppliers", new RegExp(`${ACCOUNT.source}|\\b(sites?|branch)('s|s')? (bank )?accounts?\\b|\\b(which|what|how many|list)( \\w+){0,2} (sites?|branch(es)?)\\b(?!.*\\b(spen[dt]|ordered|approval rules?)\\b)`)],
  ["rules", /\b(approval groups?|submission (rules?|blockers?|warnings?)|blockers?|watchers?|watcher rules?|kept? informed|keep \w+ informed|stop \w+ request|do i need (an? )?approval|remind(ers?|ed)|escalat\w*|approval (rules?|limits?|thresholds?|matrix|chains?|flows?|process|steps?)|who (has to |needs to |must |should |can |will |else |would )*approves?\b|approvers? (doesn'?t|does not|don'?t|never|is slow|ignores?))/],
  ["codes", /\b(account(ing)? codes?|charts? of accounts?|coa|gl( codes?| accounts?)?|general ledger|cost codes?)\b/],
  ["connections", /\b(erps?|connections?|integrat\w+|systems? (are |is )?connected|connected systems?|(connect|link|add|set ?up)\b.*\b(other|another|our|a) systems?|sap|ariba|coupa|ivalua|gep|zycus|jaggaer|basware|netsuite|oracle|workday|dynamics|quickbooks|xero|tally|slack|teams)\b/],
  ["policies", /\bpolic(y|ies)\b|\bauto(matic(ally)?)?[- ]?approv\w*|\bapprove\w*\b.*\bautomatically\b|\bsplit (purchases?|orders?)\b|\bcontrols\b/],
  ["budgets", /\bbudgets?\b/],
  ["agents", /\bagents?\b|\bautomations?\b|\bautopilot\b/],
  ["questions", /\b(custom|extra|additional|our own) (fields?|questions?)\b|\bquestions? (do we ask|to|on|in|for) (the|a|our)?\s*(\w+ )?(forms?|requests?)\b|\bquestions? do we ask\b/],
  ["analytics", /\banalytics?\b|\b(power ?point|slides?|pdf|excel|workbook|spreadsheets?|dashboards?|charts?(?! of accounts?)|graphs?)\b.*\b(spen\w+|report\w*|figures|numbers|management|board)\b|\b(download|export)\b.*\bspen\w+|\b(spen\w+|management|board|monthly|quarterly|procurement|buying) (report\w*|charts?(?! of)|slides?|deck|dashboards?)\b|\breports?\b.*\b(excel|power ?point|slides?|pdf|download|export)\b|\b(download|export|make|get|create|build|run)\b.*\breports?\b/],
  ["spending", /\b(spen[dt]|spends|spending|expenditure)\b|\btop (suppliers?|categories|vendors?)\b|\bhow much (have|did|do|has) (we|i|everyone)\b.*\b(buy|bought|order(ed)?|purchased?)\b/],
  ["lists", /\blists? (do we|are there|of values)\b|\bwhat lists\b|\bdropdowns?\b|\b(cost cent(er|re)s?|departments?|delivery addresses|units? of measure|commodity codes?|categories|category)\b/],
  ["people", /\b(sign(ed)?|log(ged)?)[ -]?in\b|\b(joined|been invited)\b|\b(people|persons?|users?|colleagues?|team ?mates?|team members?|employees?|roles?|permissions?|who has access|access|admins?|administrators?)\b|\binvite (someone|somebody|anyone|a user|a person|a colleague|my)\b/],
  ["plan", /\b(change|set|switch|choose|show\w*|which)\b.*\b(currenc(y|ies)|in dollars|in rupees|in euros)\b|\bexchange rates?\b|\b((our|your|my|the|current) plan|licen[cs]es?|subscription|trial|seats?|modules?|settings?|workspace)\b/],
  ["catalogs", /\bcatalog(ue)?s?\b|\bpunch ?outs?\b/],
  ["invoices", /\binvoic\w*|\bbills?\b|\bpayments?\b|\b(un)?paid\b|\bpay\b|\bpayable\b|\bowe[ds]?\b|\b(three|3)[- ]way\b/],
  ["contracts", /\bcontracts?\b|\bagreements?\b|\bndas?\b|\bmsas?\b|\bsows?\b|\bclauses?\b|\bsignatures?\b|\bsign(ed|ing|s|atory|atories)?\b|\brenew\w*/],
  ["sourcing", /\bsourcing\b|\bquot(e|es|ed|ing|ation|ations)\b|\brf[pqix]s?\b|\bbid(s|der|ders|ding)?\b|\btenders?\b|\bdeadlines?\b/],
  ["tprm", /\btprm\b|\bthird[- ]?part(y|ies)\b|\bassess(es|ed|ing|ments?)?\b|\bexposures?\b|\bdue diligence\b|\brisk (files?|questions?|questionnaires?|reviews?)\b/],
  ["risk", /\brisk\w*|\bsanction\w*|\brat(ing|ings|ed)\b/],
  ["onboarding", /\bonboard\w*|\bdocuments?\b|\bcertificates?\b/],
  ["inventory", /\binventor(y|ies)\b|\breceipts?\b(?! (printers?|paper|books?|rolls?))|\bgr[-\s#]?\d{5,}\b|\bvoid(ed|ing|s)?\b/],
  ["orders", /\borders?\b|\bordered\b|\bpos?\b|\bdeliver(y|ies|ed|ing)?\b|\barriv\w*|\breceiv\w*|\bshipments?\b|\bshipped\b|\b(has|have|needs?) to be sent\b|\bbought\b|\b(do|did|have|has) (we|i) (usually )?(buy|get|purchase)\b/],
  ["requests", /\brequests?\b|\brequisitions?\b|\breqs?\b|\bmy purchases?\b|\bdrafts?\b/],
  ["suppliers", new RegExp(`\\bsuppliers?\\b|\\bvendors?\\b|${SITE.source}`)],
  ["approvals", /\bapprov\w*|\bdecisions?\b|\bdecide\b|\bcovers?\b.*\bfor\b|\bout of office\b|\baway\b|\bholidays?\b|\bdelegat\w*/],
  ["today", /\b(needs? (me|my attention)|to[- ]?do|today|focus|priorit(y|ies|ise)|summar(y|ise)|overview|briefing|dashboard|going on|catch me up)\b/],
  ["catalogs", /\bhow much (is|are|does|do|would) (?!it\b|this\b|that\b|they\b|we\b|i\b)|\b(prices?|cost) (of|for)\b/],
];
/** Theirs to decide, whatever kind of thing it is. */
const FOR_ME = /\bwaiting (for|on) me\b|\bneeds? my (approval|decision|sign[- ]?off)\b|\bmy approvals?\b|\b(do|should|must|have) i\b(?! need (an? )?approval).*\bapprov|\bi (need|have) to approve\b|\bfor me to approve\b|\bapprovals? (queue|inbox)\b/;

const HOW = /^\s*(please\s+)?(how (do|does|can|could|to|should|would)\b|what (happens(?! next| now)|do i do|should i do|if)\b|(can|could|may) (i|we|one|a|an|the|someone|people|requesters?|suppliers?)\b|is it possible|where (do|can|should) (i|we)\b|(show|tell|teach) (me|us) how|explain how|what('s| is) the (process|way|procedure)|steps\b|guide\b|walk me)|\bwhat (do|should) i do\b|\bremind(ers?|ed)\b|\bhow (do|can|should|would) (i|we|you|they)\b|\bwhat can (each|every|an?) \w+( \w+)? do\b/;
const DO = /^\s*((please|kindly)\s+|(i|we)\s+(want|need|would like|have)\s+to\s+|(i|we)'d like to\s+|let'?s\s+|help me( to)?\s+)*(add|create|new|make|set ?up|invite|upload|write|draft|raise|start|connect|enter|record|send|approve|reject|cancel|change|edit|update|delete|remove|(turn|switch) (on|off)|close|block|extend|renew|terminate|download|export|print|test|onboard|register|void)\b/;
const BUY = /^\s*((please|kindly)\s+|(can|could|would) (you|i)( please)?\s+|(i|we)\s+(want|need|would like|have)\s+to\s+|(i|we)'d like to\s+|let'?s\s+|help me( to)?\s+)*(buy|order|purchase|procure|reorder|get)\b(?!\s+(status|history|numbers?|lists?|track\w*|updates?|orders?|requests?|requisitions?|me (my|the|all)|my|the list|all|rid|started|approv\w*)\b)(?=\s+\S)/;
const NEED = /\b(i|we)('ll| will)? ?(need|want|require)\b(?! (help|to know|to see))|^\s*(need|want|looking for)\b(?! help)/;
const SHOW = /^\s*(which|what|who|when|where|why|show|list|find|open|search|see|view|any|are|is|do|does|did|has|have|how (many|much|long|far|is|are)|give me|tell me|status|track)\b/;
const NOT_LOOKING = /\b(my|our|we|i|me|us|open|late|waiting|this|that|now)\b/;

const IT = /\b(it|it'?s|its|this|that|they|them|their|he|she|these|those)\b/;
const PLURAL = /\b(requests|requisitions|orders|pos|invoices|bills|contracts|agreements|suppliers|vendors|quotes|rfqs|rfps|bids|approvals|ones|budgets|policies|agents|everything|all)\b/;
const BARE = /^\s*(what('s| is|s)? (happening|next|missing|the (status|hold ?up|problem|total|value|due date)|left|wrong|outstanding)|what happens next|why\b|status\b|when\b|who\b|where\b|is (it|this)\b|how (much|long|far)\b|any (news|updates?)|and (then|now)\b)/;

/** What each list can be narrowed to. The keys are the pages' own. */
export const VIEWS: Partial<Record<AreaKey, [string, RegExp][]>> = {
  requests: [["draft", /\bdrafts?\b|not (yet )?submitted|unsubmitted/], ["closed", /reject|turned down|not approved|declined|cancel/], ["approval", /\b(waiting|pending|stuck|awaiting|held up|in approval|for approval|unapproved|slow)\b/], ["approved", /\bapproved\b|\bordered\b/]],
  orders: [["late", /\blate\b|overdue|delayed|behind/], ["send", /\b(to send|not sent|unsent|be sent|ready to (send|go)|haven'?t (been )?sent)\b/], ["approval", /\bapprov/], ["waiting", /\b(awaiting|on (its|their|the) way|arriving|expected|due|coming|open|outstanding|(not|haven'?t|hasn'?t|didn'?t) (yet )?(been )?(delivered|arrived?|come|turned up)|in transit|waiting)\b/], ["done", /\b(delivered|received|completed?|finished|arrived)\b/]],
  inventory: [["voided", /\bvoid/], ["receive", /\b(to receive|to come|not (yet )?(received|arrived)|still|waiting|expected|outstanding|coming)\b/], ["part", /\bpart(ly|ial|ially)?\b/], ["full", /\b(full|fully|complete|completely)\b/]],
  invoices: [["late", /\boverdue\b|\blate\b|past due/], ["fix", /\b(on hold|held|don'?t match|doesn'?t match|mismatch\w*|exceptions?|problems?|wrong|sort out|stuck|blocked|hold)\b/], ["approve", /\bapprov/], ["rejected", /\brejected\b|\breturned\b/], ["pay", /\b(to pay|unpaid|not (yet )?(been )?paid|owe|payable|have to pay|need(s)? paying|due)\b/], ["paid", /\bpaid\b/]],
  contracts: [["over", /\b(ended|expired|terminated|cancelled|over)\b/], ["ending", /\b(end|ends|ending|expir\w*|renew\w*|notice|run(s|ning)? out|lapse)\b/], ["sign", /\bsign/], ["approve", /\bapprov/], ["supplier", /\b(negotiat\w*|with (the )?suppliers?)\b/], ["writing", /\b(drafts?|being written|unfinished)\b/], ["live", /\b(active|in force|live|current|running)\b/]],
  sourcing: [["decide", /\b(decide|decision|compare|evaluat\w*|award|choose|closed)\b/], ["prepare", /\b(drafts?|to send|not sent|prepar\w*)\b/], ["done", /\b(awarded|chosen|won|winner)\b/], ["cancelled", /\bcancel/], ["open", /\b(open|out for|waiting|live|running|due)\b/]],
  suppliers: [["preferred", /\bprefer/], ["risk", /\brisk/], ["stopped", /\b(blocked|inactive|not in use|retired|stopped)\b/], ["review", /\b(to (review|approve)|ready|finished|review|decision)\b/], ["onboarding", /\b(onboard\w*|aren'?t approved|not (yet )?approved|unapproved|waiting|pending|new|stuck)\b/], ["approved", /\b(approved|active)\b/]],
};
VIEWS.onboarding = VIEWS.suppliers;
VIEWS.risk = VIEWS.suppliers;

// Everything that's part of asking rather than part of the answer.
const FILLER = new Set(("a an the and or but of for from to in on at by with about into over under than then so if as is are was were be been being am do does did done doing has have had having can could may might must shall should will would "
  + "i me my mine we us our ours you your yours he she it its they them their theirs this that these those there here who whom whose what what's whats which when where why how all any some each every both few more most other another such only just also too very really "
  + "please thanks thank hi hello hey ok okay yes no not don't doesn't didn't isn't aren't haven't hasn't won't can't cant dont show list find open search see view look looking give tell get know need needs needed want wants like let lets help much many long far still yet now soon currently right today yesterday tomorrow week month months year years quarter last next past recent recently latest newest first ago since until before after during between far "
  + "status track tracking progress update updates news happening happened happen going go goes gone come came coming info information details detail record records number numbers total totals amount amounts value values worth cost costs price prices count name names named called one ones thing things stuff something anything everything anyone someone everyone everybody "
  + "waiting pending stuck awaiting held hold up down out off due late overdue delayed open closed new old draft drafts send sent unsent submitted submit approve approved approval approvals approver approvers approving unapproved reject rejected decline declined cancel cancelled decide decision decisions ready active inactive live current expired expire expires ending end ends ended renew renewal renews sign signed signature signatures signing pay paid unpaid payment payments payable owe match matching matched mismatch exception exceptions problem problems wrong issue issues missing outstanding left remaining used use using available review compare best top biggest highest lowest most least "
  + "purchase purchases purchasing buy buying bought order orders ordered ordering request requests requested requisition requisitions invoice invoices bill bills contract contracts agreement agreements supplier suppliers vendor vendors quote quotes quoted quotation bid bids bidding sourcing catalog catalogs catalogue catalogues item items product products budget budgets policy policies agent agents rule rules deliver delivery deliveries delivered arrive arrived arriving receive received receipt receipts inventory void voided gr fully partially partial shipment document documents certificate certificates onboard onboarding onboarded risk risks risky rating rated rate score spend spent spending spends money category categories department departments people user users person role roles access account accounts code codes question questions lists plan seat seats licence license settings setting workspace connection connections connected system systems activity history changed change changes made "
  + "approves reminder reminders reminded ask asks asked asking nearly almost admin admins administrator explain describe form forms covers cover covering away raise raised reorder turn switch switched expiring expires centre centres center centers export download upload uploaded average longest oldest controls control happens happens write set address addresses commodity unit units extra additional custom three way ways pos po reqs req assessment assistant app ocriwa high low medium critical preferred me? make made add added create page say says said mean means kind type types part parts work works working does? date dates time times day days per against within there's that's who's where's it's i'm we're they're i've we've have? handled handle responsible site sites branch branches bank into goes between because via company companies ourselves myself").split(/\s+/));

/** The telling words of a question. Pure. */
export const tellingWords = (text: string) => [...new Set((text.toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}'&.-]*/gu) ?? []).map(w => w.replace(/'s$|[.'-]+$/g, "")).filter(w => w.length > 1 && !FILLER.has(w) && !/^\d{1,3}$/.test(w)))].slice(0, 8);

export function periodIn(t: string): Period | undefined {
  if (/\blast month\b/.test(t)) return "last-month";
  if (/\blast year\b/.test(t)) return "last-year";
  if (/\b(this|current) year\b|\byear to date\b|\bytd\b|\b(12|twelve) months\b/.test(t)) return "year";
  if (/\b(quarter|(3|three) months)\b/.test(t)) return "quarter";
  if (/\btoday\b/.test(t)) return "today";
  if (/\bthis week\b/.test(t)) return "week";
  if (/\b(this|current) month\b|\bmonth to date\b/.test(t)) return "month";
  return undefined;
}
export const viewIn = (area: AreaKey | null, t: string) => (area && VIEWS[area]?.find(([, r]) => r.test(t))?.[0]) || undefined;

/** Pure. */
export function understand(text: string, where: Where = {}): Ask {
  const t = text.toLowerCase().replace(/[’]/g, "'").trim(), ref = refIn(text), mine = /\b(my|mine|i|i've)\b/.test(t) && !/\bwe\b/.test(t);
  const make = (act: Act, area: AreaKey | null, more: Partial<Ask> = {}): Ask => ({ act, area, mine, words: tellingWords(text), sure: true, ...more });
  if (ref) return make("show", AREA_OF[ref.kind], { ref, words: [] });
  if (/^\s*(hi|hello|hey|good (morning|afternoon|evening)|namaste)\b[\s!.,]*(there)?[\s!.]*$/.test(t)) return make("hello", null);
  if (/^\s*(thanks?|thank you|great|perfect|ok(ay)?|cool|got it|nice)\b[\s\w!.,]{0,20}$/.test(t) && !/\?/.test(t)) return make("thanks", null);
  if (/\b(what|how) (can|do|could) (you|this|the assistant) (do|help|know|answer)|\bwhat can i ask\b|^\s*help( me)?[\s!?.]*$/.test(t)) return make("help", null);

  const how = HOW.test(t), found = NOUNS.filter(([, r]) => r.test(t)).map(([k]) => k);
  if (!how && BUY.test(t)) return make("buy", "intake");
  if (!how && !SHOW.test(t) && (NEED.test(t) || /^\s*\d+\s*[a-z]/.test(t)) && (/\d/.test(t) || found.length === 0)) return make("buy", "intake");

  const near0 = /\bthis\b/.test(t) ? where.page ?? where.last?.record : where.last?.record ?? where.page, topic = topicIn(t);
  // "Which account is this paid into?" on an invoice, and "which site does it go to?" on an order, are about that record.
  if (!how && near0 && topic && ((near0.kind === "invoice" && (topic === "account" || IT.test(t))) || (near0.kind === "order" && topic === "sites" && IT.test(t))) && tellingWords(text).length === 0) return make("show", AREA_OF[near0.kind], { record: near0, words: [] });
  let area: AreaKey | null = !how && FOR_ME.test(t) ? "approvals" : found[0] ?? null;
  // "How much have we spent by department" asks for the money, and "requests from the IT category" for the requests.
  if (area === "lists" && !/^\s*(our |the |my )?(categor|department|cost cent|delivery address|unit|commodit)/.test(t) && !/\b(add|new|create|change|remove|what|which|list)\b.*\b(categor|department|cost cent|address|unit|commodit)/.test(t)) area = found.find(k => k !== "lists") ?? area;
  if (area === "people" && /\brequest(er|or)s?\b/.test(t) && found.includes("requests")) area = "requests";
  if (/\bwhat can (each|every|an?) \w+( \w+)? do\b/.test(t)) area = "people";
  const doing = DO.test(t), plural = PLURAL.test(t), points = IT.test(t);

  // "It", "this order", or a question with no subject: the one they were just talking about, or the page they're on.
  const near = /\bthis\b/.test(t) ? where.page ?? where.last?.record : where.last?.record ?? where.page;
  const theirs = near && (near.kind === "supplier" ? ["suppliers", "onboarding", "risk", "tprm"] : [AREA_OF[near.kind]]);
  if (near && theirs && !how && !plural) {
    if ((points || BARE.test(t)) && (!area || area === "rules" || area === "approvals" || area === "today" || theirs.includes(area))) return make("show", area && theirs.includes(area) ? area : AREA_OF[near.kind], { record: near, words: [] });
    if (area && theirs.includes(area) && tellingWords(text).length === 0 && !viewIn(area, t) && !doing) return make("show", area, { record: near, words: [] });
  }
  // "What have we ordered from them?" is about orders, but only that supplier's.
  if (near?.kind === "supplier" && points && area && ["orders", "invoices", "contracts", "requests", "spending"].includes(area) && !how) return make("show", area, { record: near, view: viewIn(area, t), words: [] });
  // "And the late ones?"
  if (!area && !how && where.last && (/^\s*(and|what about|how about|only|just)\b|\bones?\b/.test(t) || viewIn(where.last.area, t))) area = where.last.area;

  if (how) return make("how", area ?? where.last?.area ?? null, { sure: !!area });
  if (area) {
    const rest = tellingWords(text).filter(w => !NOUNS.find(([k]) => k === area)![1].test(w));
    if (/^\s*(explain|tell me about|describe)\b/.test(t) || (/^\s*what('s| is| are| does|s)\b/.test(t) && !NOT_LOOKING.test(t) && !/\bin (the|our)\b/.test(t) && !viewIn(area, t) && rest.length === 0 && t.split(/\s+/).length <= 8 && !/\b(left|which|what (requests|orders|invoices|contracts|suppliers|budgets|policies|agents|lists))\b/.test(t))) return make("explain", area);
    // "Raise a request for 20 chairs" is the purchase itself.
    if (doing && (area === "requests" || area === "intake") && !/^\s*(\w+\s+){0,5}(cancel|change|edit|update|delete|remove|approve|reject|upload|download|export|print)\b/.test(t) && rest.length > 0) return make("buy", "intake");
    if (doing && !/^\s*(open|close)\b/.test(t)) return make("how", area);
    // "Has my laptop order arrived?" wants that order, wherever it has got to.
    const words = rest, open = words.length > 0 && /^\s*(has|have|did|does|is|when|where|status)\b/.test(t);
    return make("show", area, { view: open ? undefined : viewIn(area, t), period: periodIn(t), words });
  }
  return make(doing ? "how" : "show", null, { sure: false, period: periodIn(t) });
}

export const areaName = (k: AreaKey) => AREAS[k].label;

/** Whether something said while writing a request is a question about the platform instead. A draft in progress makes "it" the draft. Pure. */
export function asksInstead(text: string, drafting: boolean): boolean {
  const t = text.toLowerCase().replace(/[’]/g, "'").trim(), a = understand(text);
  if (a.act === "help") return true;
  if (!a.sure || !a.area || a.act === "buy" || a.act === "hello" || a.act === "thanks" || /^\s*(what|how) about\b/.test(t)) return false;
  if (a.ref) return !drafting || /\?|^\s*(where|what|status|show|track)\b/.test(t);
  if (!HOW.test(t) && !SHOW.test(t)) return false;
  return /\?\s*$/.test(t) || /^\s*(how|what|which|where|when|why|who|show|list)\b/.test(t) ? !drafting || !IT.test(t) || a.area === "rules" : false;
}
