# Changelog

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
