# Ocriwa Procurement Platform

AI-assisted intake → supplier validation → approval routing → (future) downstream
ERP requisition creation, built per the Ocriwa MVP scope. Multi-tenant:
each client company gets its own workspace and fully isolated data.

## What's built (Sprints 1–4 of the original roadmap, now multi-tenant)

- **Multi-tenancy** — every client is an `Organization`. All data — users, suppliers, requisitions —
  is scoped to an organization at the database level, enforced in every query,
  not just hidden in the UI. See "Multi-tenancy" below for the full picture.
- **User module** — email/password + Google sign-in (Supabase Auth), profile
  onboarding (department, cost center, manager, currency), four roles
  (Requestor, Approver, Procurement, Admin) with server-side route protection.
- **Supplier module** — searchable supplier master, "request new supplier"
  workflow with PENDING_APPROVAL → ACTIVE/BLOCKED status.
- **Intake module** — both a structured form and a conversational chatbot.
  The chatbot uses a **rule-based NLU agent** (`lib/intake-agent.ts`), not a
  paid LLM — see that file's header comment for the exact upgrade path once
  you're ready to wire in a real Anthropic/OpenAI key.
- **Requisition module** — drafts are created from either intake path, with
  line items and an amount-based approval workflow
  (`lib/approval-matrix.ts`): Manager → Manager+Director → Procurement+Finance.
- **Admin module** — user role management, pending supplier review.

## Multi-tenancy

**How a new client gets onboarded:** someone fills in `/create-organization` with
their company name, their name and a work email. Personal and throwaway mailboxes
are refused (`lib/company-email.ts`). We email a link; opening it and choosing a
password creates the `Organization`, named after the email's domain, and that
person as its `ADMIN`, on a 14-day trial with every module. Until then nothing
exists except a `WorkspaceSignup` row (`lib/workspace-signup.ts`). One company
domain gets one workspace; a second person from it is told who to ask.

**Which workspace a request is for:** everyone can use the one shared address
(`app.veltriance.com`), where the workspace is that of whoever is signed in. A
workspace can also have its own address (`acme.app.veltriance.com`), where
`proxy.ts` reads it from the `Host` header. `lib/tenant.ts`'s
`getCurrentOrganization()` settles both cases, and every API route and page
includes `organizationId` in its queries. That answer is a claim, not a
permission: `getCurrentUser()`, `getMemberOrganization()`, `orgAccess()` and
`requireAdmin()` check the signed-in person with Supabase and that they belong
to it.

**What changed in the schema:** every previously-globally-unique field that
should really be unique *per client* now is — `User.employeeId`,
`Supplier.code`, and `Requisition.requisitionNumber` are all
`@@unique([organizationId, ...])` instead of plain `@unique`, so each client's
requisition numbering independently starts at `REQ-2026-00001`, two different
clients can both have an employee `EMP-001`, and so on.

**Local development:** use `localhost:3000`, or `acme.localhost:3000` to act as a
workspace's own address. No `/etc/hosts` editing needed.

**Giving workspaces their own addresses:** add a wildcard DNS record
(`*.app.yourdomain.com` to Vercel) and the same wildcard domain in Vercel's
project settings. `NEXT_PUBLIC_ROOT_DOMAIN` must be the shared address. Settings
shows a workspace its own address only once it really answers
(`lib/own-address.ts`). Without the wildcard everything works at the shared
address. A session belongs to the address it was made on, so someone who
switches from one to the other signs in again.

## Deliberately not built yet

- **Purchase Orders** — converting approved requisitions into POs, with
  email / cXML / manual routing to suppliers.
- **Configurable approval chains** — the matrix is still hardcoded in
  `lib/approval-matrix.ts`. Replacing it with an admin-configurable,
  condition-based rules engine (department, category, amount combinations)
  is next.
- **User invitations** — admins can change roles for existing users, but
  can't yet invite someone by email who hasn't signed up themselves.
- **Admin configuration: custom fields, lookups, chart of accounts** —
  client-specific dynamic fields, reference data management, and
  segment-based account/company-code mapping.
- **Richer Coupa-style supplier module + interactive homepage.**
- **ERP integration framework** (Coupa/SAP/Ivalua/Oracle connectors) — these
  need real API credentials from each platform, which the business doesn't
  have yet. The schema already has `erpTargetSystem` / `erpReferenceId`
  fields on `Requisition` ready for this, and a requisition lands in
  `ERP_SYNC_PENDING` status once fully approved — that's the hook point for
  the first real connector.
- **Supplier Recommendation Agent** (lowest-cost / highest-rated supplier
  suggestions) — needs supplier rating data to accumulate first.
- **Dashboards, reporting, audit logs.**
- **SSO / Microsoft Entra login** — only Google OAuth + email/password are
  wired up.

## Stack

- Next.js (App Router) + TypeScript + Tailwind — frontend and API routes in
  one app, one Vercel deployment.
- Supabase — Postgres database + authentication (free tier).
- Prisma 6 — schema and queries (`prisma/schema.prisma`). Deliberately pinned
  below Prisma 7, which restructures how connection URLs and the client are
  configured in a way that's still actively changing release to release —
  Prisma 6's simpler, stable `datasource { url, directUrl }` pattern is the
  more reliable choice for now. Ignore any "update available" prompts.
- Zod — request validation on every API route.

This intentionally diverges from the original spec's separate NestJS
backend — a single Next.js app is simpler to deploy for free and is the
same pattern already used for veltriance.com. Split out a dedicated backend
service later if/when there's a real reason to (e.g. long-running async ERP
sync jobs that don't fit a serverless request/response model).

## Local setup

See the full step-by-step setup guide provided alongside this codebase for
creating a free Supabase project, configuring Google OAuth, and deploying to
Vercel. Quick reference once you have your credentials:

```bash
npm install
cp .env.example .env   # fill in your Supabase values
npm run db:push        # syncs the Prisma schema to your Supabase database
npm run dev
```

Then open `localhost:3000` — this redirects to `/create-organization` since
the root domain has no tenant. Create your first workspace there; you'll be
the Admin automatically, no manual database step required.

If you're upgrading an existing local copy of this project from before
multi-tenancy: the schema changed (new `Organization` model, new required
`organizationId` columns, changed unique constraints), so `npm run db:push`
needs to run again. Any existing test data won't have an `organizationId` and
will conflict with the new schema — easiest path is to reset your Supabase
project's tables (Table Editor → delete the existing rows, or drop and
recreate the `public` schema via the SQL Editor) and re-push fresh, then
re-test the signup → create-organization → onboarding → intake → approval
flow from scratch under the new tenant model.

