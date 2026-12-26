# SitePilot AI

> **Don't just find website problems. Help fix them.**

SitePilot AI is a free, evidence-first website analysis and improvement platform for small-business owners, website owners, freelance developers, and web agencies.

---

## Project Status

- **Completed & pushed stages:** **Stage 1** (Foundation), **Stage 2** (Website Scanner), **Stage 3** (AI Explanations & Recommendations), **Stage 4** (Fix Approval Centre & Security Hardening)
- **Accepted architecture ([ADR-0001](docs/ADR-0001-technology-stack.md)):** Firebase Authentication, Firebase SQL Connect, Cloud SQL for PostgreSQL, Google Cloud Run, Google Cloud Secret Manager, and GitHub App (planned for future Stage 5 only; **Firestore is not used**)
- **Stage 5 (GitHub App & Pull Request workflow):** **Planned only — not started**
- **Cloud resources provisioned:** **No** (no live Cloud SQL / SQL Connect DB, Firebase Auth, Secret Manager bindings, GitHub App, or Cloud Run deployment verified yet)
- **Database migration status:** Planning DDL only (`sql/migrations/0001_initial_schema.sql`, `0002_fix_approval_hardening.sql`); specific single DDL migration runner pending technical verification

## Local Development

```bash
# 1. Install dependencies (if not already installed; requires Node >=24.12.0 <25.0.0)
npm install

# 2. Copy safe environment placeholders (optional for viewing landing/auth UI)
cp .env.example .env.local

# 3. Run development server (binds to 127.0.0.1:8080)
npm run dev

# 4. Run checks
npm run typecheck
npm run lint
npm test
npm run build
```

> Without live Firebase Authentication, Cloud SQL / Firebase SQL Connect, PageSpeed Insights, or Gemini credentials in `.env.local` (or Google Cloud Secret Manager in Cloud Run), cloud-dependent operations return honest unconfigured states (`503`) rather than mock sessions or fake data.

## Workspace Model

- **Active repository:** private GitHub repo (`main` branch), developed locally inside the remote VM.
- **Documentation & backups:** Google Drive (`web development` project folder — not auto-synced with this VM).

## Documentation

- [docs/SITEPILOT_MASTER_SPEC.md](docs/SITEPILOT_MASTER_SPEC.md) — Canonical Master Product Specification (aligned with ADR-0001)
- [docs/ADR-0001-technology-stack.md](docs/ADR-0001-technology-stack.md) — Accepted Architecture Decision Record (Google Cloud & Firebase SQL Connect)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Stage 4 runtime architecture, ADR-0001 layers & honest unconfigured boundaries
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) — Relational Cloud SQL PostgreSQL schema (11 tables), controlled-hybrid ownership, retention & RLS model
- [docs/API_SPEC.md](docs/API_SPEC.md) — Implemented Stage 1–4 API endpoints & planned future routes
- [docs/SECURITY.md](docs/SECURITY.md) — SSRF, AI grounding, Fix Approval Centre, Admin SDK impersonation & Secret Manager controls
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — Stage and ADR history

## Next Step

Review and approve the ADR-0001 documentation alignment, then resolve pending infrastructure/spike decisions (single migration runner, SQL Connect `schema.gql` parity & `COMPATIBLE` diff check, RLS/concurrency testing, archival & `23503 -> 409` handling) before provisioning cloud services or authorizing Stage 5.
