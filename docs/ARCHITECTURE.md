# SitePilot AI — Architecture Overview (Stage 1)

## Runtime Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript (strict), Tailwind CSS v4
- **Authentication:** Firebase Authentication supporting Email/Password registration, login, logout, password recovery, and Google Sign-In as an additional option
- **Server Auth Verification:** Firebase Admin SDK verifying Bearer ID tokens and HttpOnly session cookies (`src/lib/firebase/admin.ts`)
- **Primary Database:** PostgreSQL via **Firebase SQL Connect** (schema planned in `sql/migrations/0001_initial_schema.sql` and `dataconnect/schema/schema.gql`). **Firestore is not used.**
- **Scanner Architecture:** `WebsiteScannerAdapter` interface + `PageSpeedInsightsAdapter` (`src/lib/scanner/`) — live execution activates in Stage 2 (isolated worker option evaluated before running Playwright/Lighthouse directly)
- **AI Adapter Architecture:** `AIProviderAdapter` interface + `GeminiExplanationAdapter` (`@google/genai` Interactions API, default `gemini-helium`) + `RuleBasedExplanationAdapter` fallback + `AIExplanationService` + `AIRecommendationService` (`src/lib/ai/`) — wired in Stage 3 with `store: false`, Zod validation, critical grounding rejection, mode-aware caching, CSRF Origin guard (`src/lib/security/csrf.ts`), and honest PostgreSQL persistence guards (`src/lib/db/ai-repository.ts`). `POST /api/findings/:id/fix` and approval workflows remain in Stage 4.

## Stage 1 Layer Boundaries

```text
Browser (React Client Components)
  ├── Landing & Sample Preview (clearly labelled illustrative data)
  ├── Auth Pages (/login, /signup, /forgot-password) -> Firebase Auth Client SDK
  └── Protected Dashboard (/dashboard, /dashboard/sites, /dashboard/settings)
          │
          ▼  Authorization: Bearer <idToken> / HttpOnly Session Cookie
Next.js Route Handlers (/api/*)
  ├── GET  /api/health          (safe non-secret configuration status)
  ├── POST /api/validate-url    (zero-egress SSRF syntax/IP validator)
  ├── GET/POST/DELETE /api/auth/session
  └── GET/POST/PATCH/DELETE /api/sites[/:id] -> SiteRepository (PostgreSQL guard)
```

## Design Principle: Honest Unconfigured States

Until the user reviews/accepts cloud Terms of Service and provides live credentials in `.env.local`, every cloud-dependent operation fails transparently (`503 Service Unavailable` or explicit UI notice). No fake sessions, `localStorage` databases, or fabricated audit results exist.
