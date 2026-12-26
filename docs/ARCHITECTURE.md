# SitePilot AI — Architecture Overview (Stage 4)

## Runtime Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript (strict), Tailwind CSS v4
- **Authentication:** Firebase Authentication supporting Email/Password registration, login, logout, password recovery, and Google Sign-In as an additional option
- **Server Auth Verification:** Firebase Admin SDK verifying Bearer ID tokens and HttpOnly session cookies (`src/lib/firebase/admin.ts`)
- **Primary Database:** PostgreSQL via **Firebase SQL Connect** (schema planned in `sql/migrations/0001_initial_schema.sql`, additive Stage 4 hardening DDL in `sql/migrations/0002_fix_approval_hardening.sql`, and `dataconnect/schema/schema.gql`). **Firestore is not used.**
- **Scanner Architecture:** `WebsiteScannerAdapter` interface + `PageSpeedInsightsAdapter` (`src/lib/scanner/`) — wired in Stage 2 (isolated worker option evaluated before running Playwright/Lighthouse directly)
- **AI Adapter Architecture:** `AIProviderAdapter` interface + `GeminiExplanationAdapter` (`@google/genai` Interactions API, default `gemini-helium`) + `RuleBasedExplanationAdapter` fallback + `AIExplanationService` + `AIRecommendationService` (`src/lib/ai/`) — wired in Stage 3 with `store: false`, Zod validation, critical grounding rejection, mode-aware caching, CSRF Origin guard (`src/lib/security/csrf.ts`), and honest PostgreSQL persistence guards (`src/lib/db/ai-repository.ts`).
- **Fix Approval Centre (Stage 4):** `src/lib/fixes/patch-hash.ts` (canonical SHA-256 hashing & `timingSafeEqual` verification), `src/lib/fixes/fix-service.ts` (`FixProposalService` enforcing `PENDING_APPROVAL` initial status, state-machine transitions, revoke/reopen confirmation + reason, immutable review history, and `appliedToExternalSite: false`), `src/lib/fixes/route-errors.ts`, `src/lib/db/fix-repository.ts` (`FixProposalRepository` interface with atomic `transitionProposalWithReview` contract and honest `DatabaseNotConfiguredError` guard), API handlers under `src/app/api/findings/[id]/fix/` and `src/app/api/fixes/**`, and UI components under `src/features/fixes/` mounted at `/dashboard/fixes`, `/dashboard/fixes/[id]`, and `/dashboard/scans/[id]`.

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
Next.js Route Handlers (/api/*)
  ├── GET  /api/health
  ├── POST /api/validate-url
  ├── GET/POST/DELETE /api/auth/session
  ├── GET/POST/PATCH/DELETE /api/sites[/:id]            -> SiteRepository (PostgreSQL guard)
  ├── POST/GET /api/scans[/:id][/rescan], /sites/:id/scans, /findings/:id
  ├── GET/POST /api/findings/:id/explain & /recommendations -> AI Services + AIRepository
  └── GET/POST /api/findings/:id/fix, GET /api/fixes[/:id],
      POST /api/fixes/:id/approve | /reject | /reopen   -> FixProposalService + FixProposalRepository
```

## Design Principle: Honest Unconfigured States

Until the user reviews/accepts cloud Terms of Service and provides live credentials in `.env.local`, every cloud-dependent operation fails transparently (`503 Service Unavailable` or explicit UI notice). No fake sessions, `localStorage` databases, fabricated audit results, or external website modifications exist.
