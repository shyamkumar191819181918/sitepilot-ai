# SitePilot AI — Architecture Overview (Stage 4 / ADR-0001 & ADR-0002 Aligned)

Accepted platform architecture per [ADR-0001](ADR-0001-technology-stack.md) and [ADR-0002](ADR-0002-direct-postgresql-data-access.md) (2026-12-26).

> **Data-access update (ADR-0002):** Only the Firebase SQL Connect data-access component of ADR-0001 is superseded. **Direct PostgreSQL** access via Node.js `pg` repositories and `@google-cloud/cloud-sql-connector` is now the accepted architecture. Firebase SQL Connect is deprecated/inactive; existing `dataconnect/` files remain untouched pending separate cleanup approval.

## Runtime Stack

- **Framework:** Next.js 15 (App Router, `output: 'standalone'`), React 19, TypeScript (strict), Tailwind CSS v4
- **Web Hosting (Target):** **Google Cloud Run** (containerized Node.js runtime binding to `0.0.0.0:$PORT`; not yet deployed)
- **Secrets Management (Target):** **Google Cloud Secret Manager** (runtime injection into Cloud Run; never exposed to clients)
- **Authentication:** **Firebase Authentication** supporting Email/Password registration, login, logout, password recovery, and Google Sign-In as an additional option
- **Server Auth Verification:** Firebase Admin SDK verifying Bearer ID tokens and HttpOnly session cookies (`src/lib/firebase/admin.ts`)
- **Primary Database (Target):** **Cloud SQL for PostgreSQL** accessed directly from server-side TypeScript repositories (**Firestore is not used**; concrete PostgreSQL repositories are planned, not yet implemented):
  - **Driver & pooling:** Node.js `pg` with bounded connection pools sized for Cloud Run scaling and Cloud SQL limits. Local development/tests use `DATABASE_URL` against disposable PostgreSQL instances.
  - **Cloud Run connectivity (planned):** `@google-cloud/cloud-sql-connector` using Application Default Credentials (ADC) and **automatic IAM database authentication** as the preferred production approach (subject to staging verification).
  - **Authoritative DDL owner:** **Flyway** executes versioned SQL under `sql/migrations/` (`0001_initial_schema.sql`, `0002_fix_approval_hardening.sql`, and pending uncommitted `0003_ai_explanation_discriminators.sql`).
  - **Identity separation:** Separate least-privilege identities for **Cloud Run runtime** (DML-only; non-superuser, non-table-owner, non-`BYPASSRLS`), **Flyway migrations/deployments** (DDL owner), and authorized development operations.
  - **Transaction-local RLS context:** Every user-scoped repository operation runs inside a transaction on a single checked-out `pg` client after verifying the Firebase ID token / session cookie and calling `SELECT set_config('app.current_user_id', $1, true)`, alongside explicit ownership predicates in SQL.
- **Scanner Architecture:** `WebsiteScannerAdapter` interface + `PageSpeedInsightsAdapter` (`src/lib/scanner/`) — wired in Stage 2 (isolated worker option evaluated before running Playwright/Lighthouse directly)
- **AI Adapter Architecture:** `AIProviderAdapter` interface + `GeminiExplanationAdapter` (`@google/genai` Interactions API, default `gemini-helium`) + `RuleBasedExplanationAdapter` fallback + `AIExplanationService` + `AIRecommendationService` (`src/lib/ai/`) — wired in Stage 3 with `store: false`, Zod validation, critical grounding rejection, mode-aware caching, CSRF Origin guard (`src/lib/security/csrf.ts`), and honest PostgreSQL persistence guards (`src/lib/db/ai-repository.ts`).
- **Fix Approval Centre (Stage 4):** `src/lib/fixes/patch-hash.ts` (canonical SHA-256 `v2` hashing & `timingSafeEqual` verification), `src/lib/fixes/fix-service.ts` (`FixProposalService` enforcing `PENDING_APPROVAL` initial status, state-machine transitions, revoke/reopen confirmation + reason, `expectedVersion` optimistic concurrency, immutable review history, and `appliedToExternalSite: false`), `src/lib/fixes/route-errors.ts`, `src/lib/db/fix-repository.ts` (`FixProposalRepository` interface with atomic `transitionProposalWithReview` contract and honest `DatabaseNotConfiguredError` guard; stale JSDoc at lines 64–69 regarding `version` increments is tracked for cleanup during repository implementation), API handlers under `src/app/api/findings/[id]/fix/` and `src/app/api/fixes/**`, and UI components under `src/features/fixes/` mounted at `/dashboard/fixes`, `/dashboard/fixes/[id]`, and `/dashboard/scans/[id]`.
- **Stage 5 (Planned only — NOT started):** Future repository workflow uses a least-privilege **GitHub App** (short-lived installation tokens; secret references only; branch + Pull Request creation only; no direct default-branch pushes, no auto-merge, no auto-deploy, and no execution of untrusted repository code in Cloud Run).

## Layer Boundaries

```text
Browser (React Client Components)
  ├── Landing & Sample Preview (clearly labelled illustrative data)
  ├── Auth Pages (/login, /signup, /forgot-password) -> Firebase Auth Client SDK
  └── Protected Dashboard
        ├── /dashboard, /dashboard/sites, /dashboard/settings
        ├── /dashboard/sites/[id], /dashboard/scans/[id] (Stage 2/3 report + CreateFixButton)
        └── /dashboard/fixes, /dashboard/fixes/[id] (Stage 4 Fix Approval Centre)
          │
          ▼  Authorization: Bearer <idToken> / HttpOnly Session Cookie (+ CSRF Origin on POST)
Next.js Route Handlers (/api/*) — target host: Google Cloud Run (+ Secret Manager)
  ├── GET  /api/health
  ├── POST /api/validate-url
  ├── GET/POST/DELETE /api/auth/session
  ├── GET/POST/PATCH/DELETE /api/sites[/:id]            -> SiteRepository (PostgreSQL guard)
  ├── POST/GET /api/scans[/:id][/rescan], /sites/:id/scans, /findings/:id
  ├── GET/POST /api/findings/:id/explain & /recommendations -> AI Services + AIRepository
  └── GET/POST /api/findings/:id/fix, GET /api/fixes[/:id],
      POST /api/fixes/:id/approve | /reject | /reopen   -> FixProposalService + FixProposalRepository
          │
          ▼  Verified Firebase UID -> single pg client tx: SELECT set_config('app.current_user_id', $1, true)
Direct PostgreSQL Repositories (planned: pg + @google-cloud/cloud-sql-connector; IAM DB auth preferred)
          │  (Runtime role: least-privilege DML only — no DDL / SUPERUSER / BYPASSRLS)
          ▼
Cloud SQL for PostgreSQL (sole DDL owner: Flyway executing sql/migrations/)
  └── Separate Flyway Migration Identity (DDL only in controlled deploy/maintenance runs)
```

## Design Principle: Honest Unconfigured States

Accepting ADR-0001 and ADR-0002 does **not** provision infrastructure or implement database repositories. Until the user commits pending migration `0003`, approves `pg` / Cloud SQL Connector dependencies, implements and tests the concrete PostgreSQL repositories, provisions cloud resources, binds Secret Manager secrets, and supplies live credentials, every cloud-dependent operation fails transparently (`503 Service Unavailable` or explicit UI notice). No fake sessions, `localStorage` databases, fabricated audit results, or external website modifications exist. Production Cloud SQL, automatic IAM database authentication, Cloud Run deployment, Secret Manager bindings, concrete PostgreSQL repositories, non-owner RLS verification, pool sizing, live Firebase Auth, Gemini inference, distributed rate limiting, and GitHub App integration all remain unverified as of 2026-12-26.
