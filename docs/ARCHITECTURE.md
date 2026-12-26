# SitePilot AI — Architecture Overview (Stage 4 / ADR-0001 Accepted)

Accepted platform architecture per [ADR-0001](ADR-0001-technology-stack.md) (2026-12-26).

## Runtime Stack

- **Framework:** Next.js 15 (App Router, `output: 'standalone'`), React 19, TypeScript (strict), Tailwind CSS v4
- **Web Hosting (Target):** **Google Cloud Run** (containerized Node.js runtime binding to `0.0.0.0:$PORT`; not yet deployed)
- **Secrets Management (Target):** **Google Cloud Secret Manager** (runtime injection into Cloud Run; never exposed to clients)
- **Authentication:** **Firebase Authentication** supporting Email/Password registration, login, logout, password recovery, and Google Sign-In as an additional option
- **Server Auth Verification:** Firebase Admin SDK verifying Bearer ID tokens and HttpOnly session cookies (`src/lib/firebase/admin.ts`)
- **Primary Database:** **Cloud SQL for PostgreSQL** accessed via **Firebase SQL Connect** using a controlled-hybrid model (**Firestore is not used**):
  - Single authoritative DDL migration owner executes versioned SQL under `sql/migrations/` (`0001_initial_schema.sql`, `0002_fix_approval_hardening.sql`; specific migration runner decision pending technical verification).
  - Official SQL Connect project layout preserved in `dataconnect/` (`dataconnect.yaml`, `schema/schema.gql`, `connector/connector.yaml`).
  - User-scoped operations must pass verified identity via Firebase Admin SDK `{ impersonate: { authClaims: { sub: verifiedUid, ... } } }` so connector `@auth` and `@check` directives are enforced. Un-impersonated calls bypass `@auth` and are restricted to explicit `NO_ACCESS` backend-only operations.
- **Scanner Architecture:** `WebsiteScannerAdapter` interface + `PageSpeedInsightsAdapter` (`src/lib/scanner/`) — wired in Stage 2 (isolated worker option evaluated before running Playwright/Lighthouse directly)
- **AI Adapter Architecture:** `AIProviderAdapter` interface + `GeminiExplanationAdapter` (`@google/genai` Interactions API, default `gemini-helium`) + `RuleBasedExplanationAdapter` fallback + `AIExplanationService` + `AIRecommendationService` (`src/lib/ai/`) — wired in Stage 3 with `store: false`, Zod validation, critical grounding rejection, mode-aware caching, CSRF Origin guard (`src/lib/security/csrf.ts`), and honest PostgreSQL persistence guards (`src/lib/db/ai-repository.ts`).
- **Fix Approval Centre (Stage 4):** `src/lib/fixes/patch-hash.ts` (canonical SHA-256 `v2` hashing & `timingSafeEqual` verification), `src/lib/fixes/fix-service.ts` (`FixProposalService` enforcing `PENDING_APPROVAL` initial status, state-machine transitions, revoke/reopen confirmation + reason, `expectedVersion` optimistic concurrency, immutable review history, and `appliedToExternalSite: false`), `src/lib/fixes/route-errors.ts`, `src/lib/db/fix-repository.ts` (`FixProposalRepository` interface with atomic `transitionProposalWithReview` contract and honest `DatabaseNotConfiguredError` guard), API handlers under `src/app/api/findings/[id]/fix/` and `src/app/api/fixes/**`, and UI components under `src/features/fixes/` mounted at `/dashboard/fixes`, `/dashboard/fixes/[id]`, and `/dashboard/scans/[id]`.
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
          ▼  Verified Firebase UID -> Admin SDK impersonate (planned live integration)
Firebase SQL Connect (connectors / @auth / @check / @transaction / Native SQL)
          │
          ▼
Cloud SQL for PostgreSQL (sole DDL owner: sql/migrations/; runner TBD)
```

## Design Principle: Honest Unconfigured States

Accepting ADR-0001 does **not** provision infrastructure. Until the user completes cloud provisioning, chooses the migration runner, binds Secret Manager secrets, and supplies live credentials, every cloud-dependent operation fails transparently (`503 Service Unavailable` or explicit UI notice). No fake sessions, `localStorage` databases, fabricated audit results, or external website modifications exist. Live PostgreSQL RLS, transaction concurrency, Firebase Auth, Gemini inference, distributed rate limiting, GitHub App integration, and Cloud Run deployment all remain unverified as of 2026-12-26.
