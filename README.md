# SitePilot AI

> **Don't just find website problems. Help fix them.**

SitePilot AI is a free, evidence-first website analysis and improvement platform for small-business owners, website owners, freelance developers, and web agencies.

---

## Project Status

- **Current stage:** **Stage 1 — Project Foundation & Frontend (Complete; awaiting approval for Stage 2)**
- **Cloud resources provisioned:** **No** (no Terms of Service accepted, no cloud project created, no billing attached)
- **Public deployment:** **None**
- **Primary database plan:** **PostgreSQL via Firebase SQL Connect** (Firestore is **not** used)

## Local Development

```bash
# 1. Install dependencies (if not already installed)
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

> Without live `NEXT_PUBLIC_FIREBASE_*`, `GOOGLE_CLOUD_PROJECT`, and `DATABASE_URL` / SQL Connect values in `.env.local`, sign-in, protected dashboard data, and website persistence display honest unconfigured states rather than mock sessions or fake data.

## Workspace Model

- **Active development workspace (remote VM):** `/home/antigravity/sitepilot-ai/`
- **Documentation & backups:** Google Drive (`web development` project folder — not auto-synced with this VM).

## Documentation

- [docs/SITEPILOT_MASTER_SPEC.md](docs/SITEPILOT_MASTER_SPEC.md) — Approved Master Product Specification (unmodified)
- [docs/ADR-0001-technology-stack.md](docs/ADR-0001-technology-stack.md) — Architecture Decision Record
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Stage 1 runtime architecture & honest unconfigured boundaries
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) — Relational PostgreSQL schema (11 tables) & RLS model
- [docs/API_SPEC.md](docs/API_SPEC.md) — Stage 1 API endpoints & planned future routes
- [docs/SECURITY.md](docs/SECURITY.md) — SSRF controls, auth verification, and secrets policy
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — Stage history

## Next Step

Review the Stage 1 completion report, run or inspect the app locally, and decide on cloud provisioning prerequisites before approving **Stage 2 — Website scanner**.
