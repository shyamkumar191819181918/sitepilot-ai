# Changelog

## ADR-0002 — Direct PostgreSQL Data Access Alignment (2026-12-26)
- Created and accepted [ADR-0002](ADR-0002-direct-postgresql-data-access.md), superseding **only** the Firebase SQL Connect data-access component of [ADR-0001](ADR-0001-technology-stack.md) following Stage 4.5 compatibility findings (Task 3B: SQL Connect emulator `3.4.32` with `schemaValidation: "COMPATIBLE"` against Flyway-managed PostgreSQL `18.7` dropped 21 custom `CHECK` constraints, changed 8 `ON DELETE RESTRICT` FKs to `ON DELETE CASCADE`, removed timestamp and JSONB defaults, rewrote UUID defaults, and created 13 duplicate indexes while `flyway validate` still passed).
- Selected **Option B — Direct PostgreSQL Data Access** via server-side Node.js `pg` repositories (and `@google-cloud/cloud-sql-connector` with preferred automatic IAM database authentication on Google Cloud Run) with **Flyway** as the sole authoritative DDL migration owner under `sql/migrations/`.
- Retained all other accepted ADR-0001 decisions: Next.js App Router, React, TypeScript, Firebase Authentication, Firebase Admin SDK, Cloud SQL for PostgreSQL, Google Cloud Run, Google Cloud Secret Manager, Gemini server-side adapter, PageSpeed Insights / isolated workers, GitHub, and planned Stage 5 GitHub App.
- Documented Firebase SQL Connect as deprecated/inactive; `dataconnect/` files remain untouched pending separate cleanup approval.
- Noted `sql/migrations/0003_ai_explanation_discriminators.sql` remains an uncommitted local migration (validated only on disposable PostgreSQL `18.7` via Flyway `13.14.0`).
- Recorded the pre-existing JSDoc contradiction in `src/lib/db/fix-repository.ts` (lines 64–69) as a future implementation cleanup.
- Aligned `docs/ADR-0001-technology-stack.md` (supersession notice preserving history), `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/SECURITY.md`, `docs/API_SPEC.md`, `docs/SITEPILOT_MASTER_SPEC.md`, `README.md`, and `.env.example`.
- Documentation only: concrete PostgreSQL repositories are **not** yet implemented, zero source code/tests/migrations/`dataconnect/` files were modified, zero packages were installed, zero infrastructure was provisioned, and Stage 5 has not started.

## ADR-0001 Acceptance & Documentation Alignment (2026-12-26)
- Formally accepted [ADR-0001](ADR-0001-technology-stack.md): **Firebase Authentication**, **Firebase SQL Connect**, **Cloud SQL for PostgreSQL**, **Google Cloud Run**, **Google Cloud Secret Manager**, and **GitHub App** (planned for future Stage 5 only).
- Adopted the **controlled-hybrid** SQL Connect architecture with **one** authoritative PostgreSQL DDL migration process (`sql/migrations/`; specific migration runner intentionally pending technical verification).
- Preserved `dataconnect/dataconnect.yaml`, `dataconnect/schema/schema.gql`, and `dataconnect/connector/connector.yaml` unmodified; documented the `schemaValidation: "COMPATIBLE"` `NOT NULL` stripping caveat and brownfield `firebase dataconnect:sql:setup` non-IAM-boundary note.
- Documented distinct authorization layers (Firebase Auth UID, SQL Connect `auth.uid` CEL, `@auth`/`@check`/`@redact`, Firebase Admin SDK `impersonate` vs un-impersonated bypass risk, and PostgreSQL RLS via `current_setting('app.current_user_id', true)`), explicitly disambiguating Supabase-specific terminology (such as `service_role` and Supabase `auth.uid()`).
- Explicitly identified `trg_fix_proposals_content_immutable` (`0002_fix_approval_hardening.sql`) as the single owner of `fix_proposals.version` increments so mutations do not double-increment.
- Aligned `docs/ADR-0001-technology-stack.md`, `docs/SITEPILOT_MASTER_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/SECURITY.md`, `docs/API_SPEC.md`, `README.md`, and `.env.example`.
- Documentation only: zero source code, tests, SQL migrations, or `dataconnect/` config changes; zero infrastructure provisioned; Stage 5 not started.

## Stage 4 — Fix Approval Centre (2026-12-26)
- Added canonical Stage 4 domain types (`src/types/domain.ts`) and strict Zod schemas (`src/lib/validation/schemas.ts`) supporting MVP `recommendation` and `code_snippet` proposal types only (no `repository_patch`), `MAX_FIX_PATCH_CHARS` (`16,000`), `MAX_FIX_ORIGINAL_SNIPPET_CHARS` (`4,000`), `MAX_FIX_COMMENT_CHARS` (`1,000`), and `.strict()` review request schemas rejecting client-supplied user IDs.
- Added canonical server-side SHA-256 patch hashing and constant-time verification (`src/lib/fixes/patch-hash.ts`: `computeCanonicalPatchHash`, `verifyPatchHash`).
- Extended AI provider layer (`src/lib/ai/types.ts`, `src/lib/ai/prompt-builder.ts`, `src/lib/ai/gemini-adapter.ts`, `src/lib/ai/provider-adapter.ts`) with `generateFixProposal`, strict `AI_FIX_PROPOSAL_JSON_SCHEMA`, prompt-injection boundaries, `verifyFixProposalGrounding` (pinning source/selector to scanner data or `null`, rejecting applied-fix claims and unsupported numeric claims, always setting `isIllustrative: true`), and deterministic `RuleBasedExplanationAdapter` fallback.
- Added `fixGenerateBurstLimiter` (`5 / 60s`) and `fixReviewBurstLimiter` (`15 / 60s`) in `src/lib/security/rate-limiter.ts`.
- Added `src/lib/db/fix-repository.ts` (`FixConflictError`, `FixProposalRepository` interface with atomic `transitionProposalWithReview`, honest `DatabaseNotConfiguredError` guard — zero Firestore or mock persistence).
- Added `src/lib/fixes/fix-service.ts` (`FixProposalService`) enforcing `PENDING_APPROVAL` initial status, state-machine transitions (`PENDING_APPROVAL -> APPROVED | REJECTED`, confirmed `APPROVED -> REJECTED` Revoke with reason, confirmed `REJECTED -> PENDING_APPROVAL` Reopen with reason), immutable review history, patch-hash integrity, quota fallback, and `appliedToExternalSite: false`.
- Added `src/lib/fixes/route-errors.ts` and 7 API route handlers: `GET`/`POST /api/findings/[id]/fix`, `GET /api/fixes`, `GET /api/fixes/[id]`, `POST /api/fixes/[id]/approve`, `POST /api/fixes/[id]/reject` (reject & revoke), and `POST /api/fixes/[id]/reopen` (dedicated reopen route).
- Added additive planning DDL migration `sql/migrations/0002_fix_approval_hardening.sql` (unexecuted; `0001_initial_schema.sql` preserved unmodified).
- Built Fix Approval Centre UI (`src/features/fixes/*`, `/dashboard/fixes`, `/dashboard/fixes/[id]`), added `Fixes` nav link (`src/components/layout/dashboard-shell.tsx`), mounted `CreateFixButton` on `/dashboard/scans/[id]`, and updated `/api/health` (`stage: 'stage-4-fix-approval-centre'`).
- Added Stage 4 tests: `tests/unit/fix-workflow.test.ts`, `tests/unit/fix-api-routes.test.ts`, and `tests/unit/fix-ui-components.test.ts`.
- **Security Audit Corrections:**
  - Switched all FK chains reaching `fix_reviews` from `ON DELETE CASCADE` to `ON DELETE RESTRICT` in `sql/migrations/0002_fix_approval_hardening.sql`, added soft-delete `archived_at` columns on `profiles` and `sites`, added `BEFORE TRUNCATE` trigger and `patch_hash_reviewed` format/parent-match checks, froze `proposal_type`, `assumptions_json`, and `validation_json` on `fix_proposals`, and documented `psql --single-transaction` usage without adding incompatible `BEGIN`/`COMMIT`.
  - Decoupled AI provider construction from all read and review endpoints (`GET /api/findings/:id/fix`, `GET /api/fixes`, `GET /api/fixes/:id`, `approve`, `reject`, `reopen`); only `POST /api/findings/:id/fix` constructs an AI adapter.
  - Upgraded `computeCanonicalPatchHash` (`v2`) to cover complete reviewable proposal content, preserve leading/trailing indentation, and distinguish `null` from `""`.
  - Added `version` on `FixProposalRecord` and required `expectedVersion` across review request schemas, `FixProposalService`, `FixProposalRepository.transitionProposalWithReview`, and `FixProposalDetailPage` (prevents reject-then-reopen `A-B-A` races).
  - Added streaming byte-bounded JSON reader (`src/lib/security/request-body.ts`, `16,384` bytes) and enforced `CSRF -> Auth -> RateLimit -> BoundedBody -> JSON -> Zod -> Logic` order on all Stage 4 `POST` handlers.
  - Expanded `verifyFixProposalGrounding` to scan `assumptions`, `limitations`, and `patch_content` and reject projected future `X/100` score claims even when `hasScoreEvidence` is `true`.
  - Revalidated `documentationLinks` via `safeDocumentationUrlSchema` at render time in `FixDetailView`, displayed proposal version in Developer Mode, and removed unused `forceRefresh` and `confirmed` (approve) request fields.
- Updated `docs/API_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/DATABASE_SCHEMA.md`, and `docs/CHANGELOG.md` (`docs/SITEPILOT_MASTER_SPEC.md` unmodified).
- Zero external website modifications, zero code execution, zero GitHub integration/PRs, zero cloud provisioning, no Stage 5 work started.

## Stage 3 — AI Intelligence (2026-12-26)
- Added official `@google/genai` SDK (`GeminiExplanationAdapter`) using the Interactions API (`ai.interactions.create`) with `store: false`, strict structured JSON `response_format`, default model `gemini-helium` (auto-substituting deprecated `1.5`/`2.0`/`2.5`/`4-argon` models), bounded parse retries, timeouts, and secret redaction.
- Implemented `src/lib/ai/prompt-builder.ts` with hardened `system_instruction`, `<untrusted_finding_data>` delimiter escaping, control-character stripping, recursive evidence bounding, PII-free data minimization, and `verifyExplanationGrounding` post-validation checks.
- Upgraded `src/lib/ai/provider-adapter.ts` with category-aware `RuleBasedExplanationAdapter`, `FallbackAIProviderAdapter`, honest unsupported-provider handling (`openai`), and deterministic `buildPrioritizedRecommendations`.
- Added `src/lib/db/ai-repository.ts` (honest PostgreSQL guard matching `ai_explanations`, `usage_limits`, and `activity_logs` — zero Firestore, zero fake persistence).
- Added `src/lib/ai/explanation-service.ts` coordinating cached explanation reuse, daily fair-use AI quota enforcement, rule-fallback degradation, persistence, and safe activity logging.
- Added `src/lib/security/rate-limiter.ts` (single-process sliding-window burst limiter complementing durable PostgreSQL daily quotas).
- Added `GET`/`POST /api/findings/[id]/explain` with strict UUID/JSON/Zod validation, Firebase auth verification, tenant ownership checks, burst limits, and honest 503/429/502 error mapping.
- Updated `/api/health` to report Stage 3 AI readiness safely (zero secrets exposed).
- Added `src/features/ai/finding-explanation-panel.tsx` and mounted it inside each finding on `/dashboard/scans/[id]`, displaying provenance badges, Simple/Developer mode content, illustrative-only code notices, warnings, and remaining daily AI quota.
- Added comprehensive Stage 3 unit tests (`tests/unit/ai-intelligence.test.ts`, `tests/unit/explain-api-route.test.ts`) and updated `.env.example`, `docs/API_SPEC.md`, `docs/ARCHITECTURE.md`, and `docs/SECURITY.md`.
- **Completion Pass:**
  - Added `GET`/`POST /api/findings/[id]/recommendations`, `AIRecommendationService`, `AIRecommendationsRepository`, strict recommendation Zod schemas (difficulty, qualitative expected benefit, allowlisted HTTPS docs, locked scanner metadata), and `FindingRecommendationsPanel` UI with loading/error/unavailable/fallback/empty states.
  - Updated Gemini model lifecycle rules (default `gemini-helium` after final model review; `gemini-4-argon` deprecated Dec 15, 2026 → `gemini-4-carbon`; `gemini-2.5-flash` → `gemini-3.5-flash-lite`; `gemini-2.5-pro` → `gemini-3.8-flash`; `gemini-2.5-flash-lite` preserved as active) and added non-retryable `AI_MODEL_UNAVAILABLE` classification for HTTP `404` and model-specific HTTP `400` responses.
  - Hardened grounding verification across `recommended_steps` and recommendations with critical failure rejection/retry and hard `MAX_PROMPT_CHARS` (`12,000`) prompt bounding.
  - Fixed mode-aware caching in `AIExplanationService` (prevents Simple/Developer cache collisions) and explicitly documented external-attempt quota charging policy.
  - Added `validateSameOriginForCookiePost` CSRF Origin guard for cookie-authenticated `POST` requests while preserving explicit Bearer token flows.
  - Expanded tests to cover full route security/error matrices, CSRF, prompt injection, fenced/oversized JSON, real timeout timer, mode-aware caching, quota charging, and SSR component rendering (`tests/unit/ai-ui-components.test.ts`).
  - Kept `POST /api/findings/:id/fix` and Fix Approval Centre deferred to Stage 4 per `SITEPILOT_MASTER_SPEC.md` (unmodified).
- Zero cloud resources provisioned, zero paid services enabled, zero auto-applied code fixes, no Stage 4 work started.

## Stage 2 — Website Scanner & Technical Housekeeping (2026-12-26)
- Upgraded local runtime to Node.js 24 LTS (`v24.24.0`, `npm v11.21.3`), pinned `.nvmrc` and `package.json` `engines` (`>=24.12.0 <25.0.0`).
- Aligned `eslint-config-next` to exact `15.5.31` matching `next@15.5.31` and added `@eslint/eslintrc` for FlatCompat compatibility.
- Added non-breaking `overrides: { "postcss": "^8.5.35" }` in `package.json`, resolving the 2 reported vulnerabilities (`next` moderate / `postcss` high) to `0 vulnerabilities` in both `npm audit` and `npm audit --omit=dev`.
- Created Stage 1 local Git checkpoint commit (`30a13d4`).
- Implemented `src/lib/security/ssrf-guard.ts` (DNS A/AAAA IP validation, manual redirect chain revalidation, loop/limit enforcement, streaming response byte cap).
- Implemented `src/lib/scanner/psi-normalizer.ts` (Zod-validated PageSpeed Insights v5 normalizer extracting 4 categories, nullable unavailable scores, lab vs real-user field metrics, deterministic severity/priority findings, and honest limitations).
- Implemented `src/lib/scanner/pagespeed-adapter.ts` (server-only PSI v5 API client targeting `www.googleapis.com` with `redirect: 'error'`, timeout, byte cap, safe error mapping, zero key leakage).
- Implemented `src/lib/db/scan-repository.ts` (PostgreSQL relational repository interface + honest unconfigured guard; zero Firestore).
- Implemented `src/lib/scanner/orchestrator.ts` (SSRF + DNS check, daily fair-use quota enforcement, independent mobile/desktop execution, atomic `queued -> running -> completed | failed` transitions).
- Added API routes: `POST /api/scans`, `GET /api/scans/[id]`, `POST /api/scans/[id]/rescan`, `GET /api/sites/[id]/scans`, `GET /api/findings/[id]`.
- Added dashboard pages: `/dashboard/sites/[id]` (scan launcher & history) and `/dashboard/scans/[id]` (audit report with category scores, unavailable/failed states, filters, Simple/Developer mode).
- Added controlled fixture `tests/fixtures/pagespeed-sample.json` and unit tests (`ssrf-guard.test.ts`, `psi-scanner-and-orchestrator.test.ts`).
- Zero cloud resources provisioned, zero Terms of Service accepted, zero billing attached, no deployment executed.

## Stage 1 — Project Foundation & Frontend (2026-12-26)
- Initialised Next.js 15 + React 19 + TypeScript (strict) + Tailwind CSS v4 foundation in `/home/antigravity/sitepilot-ai/`.
- Created dark navy SaaS design system tokens (`src/styles/globals.css`) and reusable accessible UI/brand components.
- Built landing page (`/`) with SSRF-validated URL entry form and clearly labelled illustrative Simple/Developer mode sample report preview.
- Built authentication architecture supporting Email/Password registration, login, logout, password recovery, and Google Sign-In as an additional option (`/login`, `/signup`, `/forgot-password`, `src/lib/firebase/client.ts`, `src/lib/firebase/admin.ts`, `/api/auth/session`).
- Built protected dashboard shell and pages (`/dashboard`, `/dashboard/sites`, `/dashboard/settings`) with honest unconfigured cloud states (no mock auth or fake data).
- Added Next.js API route handlers: `/api/health`, `/api/validate-url`, `/api/auth/session`, `/api/sites`, `/api/sites/[id]`.
- Added PageSpeed Insights scanner adapter interface (`src/lib/scanner/`) and configurable AI provider adapter + deterministic rule-based fallback (`src/lib/ai/`).
- Added relational PostgreSQL DDL migration (`sql/migrations/0001_initial_schema.sql`) covering all 11 core tables with portable RLS, plus Firebase SQL Connect planning files (`dataconnect/`).
- Added Vitest unit tests covering SSRF URL validation, auth/site schemas, fix state machine, adapters, and SQL migration integrity.
- Added `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/API_SPEC.md`, `docs/SECURITY.md`, and updated `README.md`.
- Zero cloud resources provisioned, zero Terms of Service accepted, zero billing attached, no deployment executed.

## Stage 0 — Workspace & Environment Preparation (2026-12-26)
- Created `/home/antigravity/sitepilot-ai/` workspace, copied unmodified `SITEPILOT_MASTER_SPEC.md`, created `.gitignore`, `.gcloudignore`, `.env.example`, `README.md`, `docs/ADR-0001-technology-stack.md`, and initialised local Git repository (`main`).
