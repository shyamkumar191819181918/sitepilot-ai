# Changelog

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
