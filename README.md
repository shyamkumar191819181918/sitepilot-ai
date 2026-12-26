# SitePilot AI

> **Don't just find website problems. Help fix them.**

SitePilot AI is a free, evidence-first website analysis and improvement platform for small-business owners, website owners, freelance developers, and web agencies.

---

## Project Status

- **Completed & pushed stages:** **Stage 1** (Foundation), **Stage 2** (Website Scanner), **Stage 3** (AI Explanations & Recommendations), **Stage 4** (Fix Approval Centre & Security Hardening)
- **Accepted architecture ([ADR-0001](docs/ADR-0001-technology-stack.md) & [ADR-0002](docs/ADR-0002-direct-postgresql-data-access.md)):** Next.js App Router, React, TypeScript, Firebase Authentication, Firebase Admin SDK, **Cloud SQL for PostgreSQL** accessed directly via Node.js **`pg`** repositories and **`@google-cloud/cloud-sql-connector`** (preferred: automatic IAM database auth), **Flyway** as sole DDL migration owner, Google Cloud Run, Google Cloud Secret Manager, Gemini server-side adapter, and GitHub App (planned for future Stage 5 only). **Firestore is not used.** Firebase SQL Connect is deprecated/inactive (`dataconnect/` preserved untouched pending separate cleanup approval).
- **Stage 5 (GitHub App & Pull Request workflow):** **Planned only — not started**
- **Cloud resources provisioned:** **No** (no live Cloud SQL DB, IAM database auth, Firebase Auth project, Secret Manager bindings, GitHub App, or Cloud Run deployment provisioned or verified yet; concrete PostgreSQL repositories are not yet implemented)
- **Database migration status:** `0001_initial_schema.sql` and `0002_fix_approval_hardening.sql` are committed; `sql/migrations/0003_ai_explanation_discriminators.sql` remains an **uncommitted local migration** (validated on disposable PostgreSQL `18.7` via Flyway `13.14.0`, awaiting separate commit approval). No migrations have been applied to any live cloud database.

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

> Without live Firebase Authentication, implemented PostgreSQL repositories / Cloud SQL connectivity, PageSpeed Insights, or Gemini credentials in `.env.local` (or Google Cloud Secret Manager in Cloud Run), cloud-dependent operations return honest unconfigured states (`503`) rather than mock sessions or fake data.

## Workspace Model

- **Active repository:** private GitHub repo (`main` branch), developed locally inside the remote VM.
- **Documentation & backups:** Google Drive (`web development` project folder — not auto-synced with this VM).

## Documentation

- [docs/SITEPILOT_MASTER_SPEC.md](docs/SITEPILOT_MASTER_SPEC.md) — Canonical Master Product Specification (aligned with ADR-0001 & ADR-0002)
- [docs/ADR-0001-technology-stack.md](docs/ADR-0001-technology-stack.md) — Accepted Platform Stack ADR (SQL Connect component superseded by ADR-0002)
- [docs/ADR-0002-direct-postgresql-data-access.md](docs/ADR-0002-direct-postgresql-data-access.md) — Accepted Direct PostgreSQL Data Access ADR (`pg`, Cloud SQL Connector, Flyway)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Stage 4 runtime architecture, direct PostgreSQL layers & honest unconfigured boundaries
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) — Relational Cloud SQL PostgreSQL schema (11 tables), Flyway ownership, retention & RLS model
- [docs/API_SPEC.md](docs/API_SPEC.md) — Implemented Stage 1–4 API endpoints, SQLSTATE error mapping & planned future routes
- [docs/SECURITY.md](docs/SECURITY.md) — SSRF, AI grounding, Fix Approval Centre, transaction-local RLS, IAM & Secret Manager controls
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — Stage and ADR history

## Next Step

Review and approve the ADR-0002 documentation alignment, then separately review/commit migration `0003` before approving `pg` + `@google-cloud/cloud-sql-connector` dependencies, implementing the PostgreSQL repositories and transaction-local RLS helper, running non-owner PostgreSQL integration/concurrency tests, and obtaining approval for any cloud provisioning or Stage 5 work.
