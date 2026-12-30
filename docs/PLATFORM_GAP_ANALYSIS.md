# Ocriwa — gap analysis and build order

Goal: a source-to-pay platform that runs end to end on agents with minimal human touch, credible next to
Zip and Oro Labs. Written 2026-09-21 from a review of the code (≈27,500 lines, 42 pages, 122 API routes).

**How to read this.** "Built" means it exists *and* was exercised by tests against a real database.
"Partial" means it exists but has a stated limit. The comparison with Zip and Oro is from general public
knowledge of what those products do; it is not from hands-on use of their current versions, so treat the
competitor column as a directional checklist, not a verified feature matrix.

## 1. What exists today

| Stage | State | Notes |
|---|---|---|
| Intake | Built (chat) | Aria chat intake with catalog/policy prompts. No email, Slack or Teams intake. |
| Approvals | Built | Rule-based routing by amount/category/department, parallel groups, ANY/ALL, **email one-click approval, reminders, escalation, out-of-office delegation, requester notified of outcome**, atomic decisions (Tranche 1). |
| Sourcing | Built (RFQ) | Events, supplier bid portal, deterministic scoring, award to contract or PO. No auctions, no multi-round, no weighted RFP scoring. |
| Supplier onboarding & risk | Built | Vendor self-service portal, checklist, country-specific validation, deterministic risk score, onboarding agent. No sanctions/adverse-media screening (needs a paid data provider). |
| Contracts | Built | Drafting, clause playbook, negotiation, link-based e-signature, repository, renewal alerts. Native signature only (no DocuSign). No obligation tracking. |
| Purchase orders | Built | Auto-raised on approval, email/cXML/manual transmission, change orders. One PO per requisition (schema constraint), so multi-supplier requisitions are not split. |
| Receiving & invoices | Built | Goods receipt, three-way match with tolerances, auto-approve clean matches, exceptions with override. Invoices are keyed in by staff: no supplier submission, no OCR, no credit notes, no payment run. |
| Agents | Built (starts by itself) | Document chaser, contract negotiator, renewal watch, RFQ assistant, bid evaluator, onboarding agent, request reviewer, order follow-up, invoice resolver; approval inbox and autonomy levels. Started by what happens (`lib/agents/events.ts`), with a daily run that catches anything missed. |
| Licensing | Built | Per-module licences, seat limits, operator API. No billing, no vendor admin UI. |

## 2. Gaps, by what blocks a sale

### A. Blockers for enterprise buyers (security and quality)
- **No automated tests and no CI.** Every claim above rests on ad-hoc scripts run by hand.
- **No SSO/SAML, SCIM or MFA.** Login is password or Google only.
- **Bank/tax details stored in plain text.** No field-level encryption.
- **No rate limiting** on any endpoint, including the public token pages.
- **No security headers**, no error monitoring, no documented backup/restore or DR plan.
- **Audit log is not tamper-evident or exportable.**
- Free-tier LLMs cap out at roughly 200k tokens a day per provider; production needs a paid key.

### B. What makes it "touchless" (agents end to end)
- **No orchestrator.** Agents don't react to events. Approval → sourcing decision → PO → receipt → invoice should be one
  automatic chain; today it is separate steps with humans (or a daily cron) between them.
- **No budgets or commitments.** A requisition can't be checked against remaining budget; there is no encumbrance.
- **No policy engine** beyond amount thresholds (e.g. "over X with no contract → competitive quote", preferred-supplier and
  contract-price enforcement, split-order detection).
- **No auto-sourcing trigger**, no "cheapest compliant option" recommendation at intake.
- **Intake is one channel.** Zip and Oro meet people in email and Slack/Teams.
- Agents are not evaluated (no regression suite for prompts), and there is no usage or cost metering per tenant.

### C. Breadth versus Zip/Oro
- **Analytics:** only a basic overview. No spend analysis, savings tracking, supplier performance, cycle-time or
  compliance reports; no scheduled exports.
- **Integrations:** generic outbound ERP push only. No SAP/Oracle/NetSuite/Dynamics/Tally/Zoho/QuickBooks connectors, no
  HRIS or directory sync, no webhooks/event stream.
- **Supplier network:** single-use token links rather than a persistent supplier portal (POs, acknowledgements, ASN,
  invoices, catalogues, payment status).
- **Invoices:** OCR/e-invoice ingestion, credit notes, prepayments, payment runs and bank/ERP payment status.
- **Contracts:** DocuSign/Adobe Sign, PDF export, obligation and SLA tracking, PO-against-contract compliance.
- **No-code workflow builder** for approval and routing logic beyond the rule table.
- **Commercial:** self-serve signup and trial, billing/metering, a vendor-side admin console (licences are set by API).

## 3. Build order

| # | Tranche | Why now |
|---|---|---|
| 1 | **Touchless approvals** — *done* | The biggest hole in the core flow: nobody was told about an approval. |
| 2 | **Budgets + policy engine + orchestrator** — *done* | Turns separate modules into one autonomous chain and adds the controls finance asks for first. |
| 3 | **Quality and security gate** — *part done: tests, CI, rate limiting, headers, audit export; SSO/MFA and field encryption still open* | Required before any enterprise security review. Also protects everything built since. |
| 4 | **Email intake, then Slack/Teams** — *email and Slack done (Teams not)* | Adoption: requesters stay where they already work. |
| 5 | **Analytics and savings** | What executives buy on; needs the data from tranche 2. |
| 6 | **Integrations** — webhooks, ERP/accounting connectors, HRIS, supplier invoice portal, OCR | Largest effort; depends on customer stack. |
| 7 | **Commercial** — billing/metering, operator console, self-serve trial | Needed to sell at scale; not needed for first pilots. |

## 4. Known limits of this review
- Competitor capabilities are from general knowledge, not verified hands-on.
- LLM behaviour was tested mainly with scripted responses (free-tier quotas were exhausted during development), so
  agent quality on a production-grade model is unmeasured.
- Nothing has been load-tested; there is no performance baseline.
- Most pages were verified through their APIs and libraries, not by driving a browser.

## 5. Intake-to-PO correctness pass (2026-12-03)

A focused audit of the intake → approval → PO pipeline (not the gap list above), looking for places
the code didn't do what it claimed. Fixed, with live tests against a temporary org for each:

- **Multi-supplier requisition silently sent to one supplier.** A requisition with lines from several
  suppliers raised a single PO, addressed and emailed to whichever supplier was on the first line —
  every other supplier's lines rode along in that email, never notified. Now one PO per supplier;
  lines with no supplier chosen land on their own unsent draft for Procurement to assign. Required
  relaxing `PurchaseOrder.requisitionId` from a one-to-one to a one-to-many relation (applied to the
  database; additive, no data loss).
  - [lib/requisition-approval.ts](lib/requisition-approval.ts), [lib/budget.ts](lib/budget.ts), [lib/sourcing-actions.ts](lib/sourcing-actions.ts)
- **`PO_CREATED` was dead.** The requisition status enum and dashboard both have a "PO Created" stage,
  but nothing in the real approval flow ever set it — a requisition stayed stuck on "Approved" forever,
  even after its PO was raised and sent. Only an orphaned, unused API route set it. Now both the normal
  approval path and the sourcing-award path set it, and the dashboard's "active requests" and
  "approved this month" counts were corrected to account for it.
- **Removed `app/api/procurement/orchestrate`.** A second, unreferenced implementation of
  requisition→approval→PO, not linked from any page or agent. It let any signed-in user approve any
  pending step of any requisition in the org with no role or ownership check, skipped budgets, policy
  and audit logging, and fabricated POs marked "sent" that were never actually emailed. Nothing called
  it; deleted rather than fixed.
- **Requisition detail page** now lists every PO raised from it (one per supplier) with a direct link,
  instead of a single generic "View PO" button to the whole list.
- Corrected the rejection email, which promised a "revise and resubmit" capability that doesn't exist
  in the product.

**Closed in a follow-up pass, same day:**
- **"New Purchase Order" page finished.** It had a complete form with no backend — every submission
  405'd. Added `POST /api/purchase-orders` (Procurement/Admin only, reuses the same supplier-readiness
  and sourcing-bypass checks as the automatic path) and linked it from the Purchase Orders list, so it's
  reachable and works.
- **Rejected requisitions are no longer a dead end.** A "Raise it again" action (and the rejection
  email's link) pre-fills a brand-new request from the rejected one — header, lines, GL coding, custom
  fields — for the requester to review and change before submitting. It's a new submission with its own
  number and a fresh budget/policy check, not an edit: the original rejected record is never touched.

**Found, not fixed — still on the list:**
- `generatePONumber`/`generateRequisitionNumber` count existing rows rather than using a DB sequence;
  two approvals completing at the exact same instant in the same org could in theory collide (retried,
  not silently dropped, but worth a real sequence under real concurrency).
- Budgets don't convert currency, as already noted above.
- `GET /api/requisitions/[id]` has no ownership check — any signed-in org member can read any
  requisition's full detail by ID, not just their own or ones they approve. Noticed while building the
  clone feature; not introduced by it.

## 6. Global Supplier TPRM design — implementation progress

The full 14-section design is the published artifact from 2026-12-04 (Global Supplier Onboarding &
Risk Management Solution Design). Implementation proceeds in slices against the existing supplier
onboarding code rather than as one rewrite.

**Done (2026-12-04): Section 7, the risk framework.**
- `lib/supplier-risk.ts` rewritten to the eleven named domains and their default weights, each scored
  from a real signal in this database or honestly listed as `unscored` with the reason — same
  no-fabricated-numbers rule as before, extended rather than replaced.
- Due-diligence level and reassessment cadence (`ddLevelFor`) now computed and stored
  (`Supplier.dueDiligenceLevel`, `Supplier.nextReassessmentDue`) on every recompute.
- A knock-out rule: `Supplier.sanctionsConfirmed`, set only by a deliberate, audited Procurement/Admin
  action (`POST /api/suppliers/[id]/sanctions-confirm`), forces Critical + Blocked regardless of every
  other score — the one place a human fact, not an inference, decides the outcome.
- An escalation rule: two or more of {Information security, Data privacy, Operational/BCP} scoring
  severe, combined with a `businessCritical` (single-source) flag, raises the tier to Critical even
  when the weighted composite alone would not — reachable today via a lapsed security certificate
  plus weak operational signals; fully reachable once a privacy questionnaire or cyber-rating
  provider is connected.
- Findings (`RiskFinding`) and time-bound exceptions (`RiskException`): new models, new API routes,
  and a `SupplierRiskPanel` on the supplier detail page. An overdue finding escalates once (not every
  day); an expired exception reverts to needing a fresh one — no silent permanent overrides.
- `lib/risk-lifecycle.ts`, run daily from the existing cron: reassesses suppliers whose cadence is
  due and emails Procurement/Admin when a tier gets worse, escalates overdue findings, expires lapsed
  exceptions.
- Tested: 16 pure-function unit tests (knock-out, escalation firing and not-firing, domain mapping)
  and 28 live checks against temporary orgs (12 over the lifecycle functions directly, 16 over the
  real HTTP API with real sessions), covering authorisation, validation, idempotency and the actual
  DB state after each action.

**Deliberately not done yet** (matches the design's own roadmap — these are Phase 2/3 there, not
regressions here): the 13-state supplier status model (today's four-status model stays, since
widening it touches PO/invoice eligibility checks everywhere and deserves its own pass); full country
packs beyond the six countries `lib/onboarding-requirements.ts` already covers; the questionnaire
library's domain modules and tier-based branching; continuous document-expiry nudges beyond what
already exists; ERP connectors beyond the existing generic sync; data-residency isolation.

## Supplier pages, public API rules and upload permissions (December 2026)

- **Security:** `resolveUploadActor` now checks workspace membership and role. Before, any signed-in person could
  bulk-upload users, including Admins, into any workspace whose address they opened.
- **Public API:** orders, requisitions and suppliers follow the same rules as the app (`cancelOrder`,
  `sendPurchaseOrder`, `submitDraft`, `moveSupplier`), with audit entries under the API client's name.
- **Suppliers:** one place creates, edits and changes status (`lib/supplier-change.ts`, rules in
  `lib/supplier-rules.ts`). List, detail and new-supplier pages rebuilt. Documents need a real file and open on
  one-minute links. Bank details are limited to Procurement and Admins.
- **`useAction`:** nudges React while a refresh is pending; large pages could otherwise stay stuck on "Saving…".
