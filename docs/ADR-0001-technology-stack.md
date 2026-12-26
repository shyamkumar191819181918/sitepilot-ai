# ADR-0001: Proposed Technology Stack — Google Cloud Starter Tier with PostgreSQL (Firebase SQL Connect)

- **Status:** Proposed (pending user's personal eligibility check, Terms of Service acceptance, and verification of Firebase SQL Connect availability on Starter Tier)
- **Date:** 2026-12-26
- **Deciders:** Project Owner (SitePilot AI)
- **Related Specification:** [SITEPILOT_MASTER_SPEC.md](SITEPILOT_MASTER_SPEC.md) (§9, §10, §11, §14, §16, §18)

---

## 1. Context

`SITEPILOT_MASTER_SPEC.md` §9 proposed an initial stack of **Next.js + React + TypeScript + Tailwind CSS + Supabase Auth + PostgreSQL (via Supabase) + Netlify**, with a separate worker for long-running Lighthouse/Playwright scans and a server-side AI provider adapter.

During Stage 0, the workspace was set up inside an Antigravity remote VM with the Google Cloud integration available, offering a **Google Cloud Starter Tier** path (billing-free sandbox, subject to eligibility and user acceptance of applicable Terms of Service).

Per `SITEPILOT_MASTER_SPEC.md` §0, any material departure from the documented stack must be surfaced explicitly and documented rather than silently changed.

## 2. Decision

Adopt **Option A (Google Cloud Starter Tier)** as the **proposed** target platform while preserving the core application framework and **relational PostgreSQL database model**:

| Layer | Original Spec (§9) | Proposed Stack (ADR-0001) | Notes |
| --- | --- | --- | --- |
| Frontend framework | Next.js | **Next.js** | Retained |
| UI library | React | **React** | Retained |
| Language | TypeScript | **TypeScript** | Retained |
| Styling | Tailwind CSS | **Tailwind CSS** | Retained |
| Backend / API layer | Next.js Route Handlers / server-side services | **Next.js Route Handlers / server-side services** | Retained |
| Authentication | Supabase Auth | **Firebase Authentication** | Replaces Supabase Auth; server verifies ID tokens via Firebase Admin SDK |
| Primary database | PostgreSQL through Supabase | **PostgreSQL through Firebase SQL Connect** | Preserves relational schema (§11); **Firestore is NOT used as the primary database** |
| Web hosting | Netlify initially | **Google Cloud Run** | Replaces Netlify; runs Node.js (`PORT` env var) |
| Website analysis | PageSpeed Insights API + Lighthouse (+ axe-core/Playwright later) | **PageSpeed Insights API + Lighthouse** | Retained; long-running browser worker isolated from interactive requests |
| AI integration | Provider adapter (server-only) | **Provider adapter (server-only)** | Retained; deterministic rule-based fallback when AI quota/key is unavailable |
| Version control | Git + GitHub (after authorisation) | **Local Git** (GitHub remote later with authorisation) | Initialised locally in `/home/antigravity/sitepilot-ai/` |

### Explicit Constraints

1. **No Firestore as primary database:** All core relational entities (`profiles`, `sites`, `scans`, `scan_results`, `findings`, `ai_explanations`, `fix_proposals`, `fix_reviews`, `github_connections`, `activity_logs`, `usage_limits`) remain modeled in PostgreSQL via Firebase SQL Connect.
2. **No automated cloud provisioning or ToS acceptance:** No Terms of Service are accepted by the coding agent. No Google Cloud project, database, auth provider, or billing account is created or modified in Stage 0.
3. **No paid services or billing attachment:** Usage remains constrained to free/Starter Tier eligibility. Do not link billing accounts, add payment methods, upgrade the project, or enable paid APIs without explicit user approval.
4. **Workspace boundary:** Active development takes place in `/home/antigravity/sitepilot-ai/` on the remote VM. Google Drive is used for documentation and backups only and is not assumed to sync automatically with the VM.

## 3. Alternatives Considered

### Option B — Retain Supabase + PostgreSQL + Netlify (original §9)
- **Pros:** Matches original spec word-for-word; built-in email/password auth and PostgreSQL Row Level Security (RLS) patterns.
- **Cons:** Requires creating/managing separate Supabase and Netlify accounts and credentials; not integrated with the connected Google Cloud environment.
- **Outcome:** Not selected as the preferred path, though kept conceptually compatible since our application uses PostgreSQL and standard Next.js patterns.

### Option C — Google Cloud Starter Tier with Firestore Enterprise (NoSQL)
- **Pros:** Standard Starter Tier NoSQL default.
- **Cons:** Departs from the approved relational PostgreSQL schema, foreign-key integrity rules, and SQL migration design in `SITEPILOT_MASTER_SPEC.md` §11.
- **Outcome:** **Explicitly rejected** by project owner for primary data storage.

## 4. Consequences & Required Follow-Up Checks

### Positive
- Preserves Next.js, React, TypeScript, Tailwind CSS, and relational PostgreSQL data modeling.
- Consolidates auth, relational database, and web hosting under Google Cloud / Firebase.
- Keeps the app server-verified and compatible with future containerised/isolated scanning workers.

### Risks & Open Verification Items (to resolve before provisioning / Stage 1)
1. **Firebase SQL Connect on Starter Tier:** Confirm current Starter Tier eligibility, Terms of Service, free-tier quotas, and regional availability for Firebase SQL Connect PostgreSQL instances when the user reviews the terms.
2. **Authentication UX alignment:** Spec FR-01/FR-02 describe registration, login, logout, and password recovery. On Google Cloud Starter Tier, verify whether Firebase Authentication is restricted to Google Sign-In only or whether email/password + password recovery is permitted and desired. Flag any limitation explicitly before implementing auth screens.
3. **Data isolation mechanism (replacing Supabase RLS):** Because Supabase-specific RLS helpers (`auth.uid()`) do not apply verbatim, enforce strict per-user isolation through **both** authenticated server-side ownership checks (derived from verified Firebase ID tokens, never client-supplied `user_id`) **and** PostgreSQL/SQL Connect authorization rules.
4. **Next.js on Cloud Run:** Validate production build mode (e.g., Next.js `output: 'standalone'` or standard `next start` binding to `0.0.0.0:$PORT` on Cloud Run and `127.0.0.1:$PORT` locally) during Stage 1/deployment planning.
5. **Long-running Lighthouse / Playwright worker:** Keep interactive scan queueing separate from heavy browser audits, consistent with spec §9 and §14.2.
6. **External backups:** Remember to back up milestone documentation and exports to Google Drive or an authorised GitHub repository once approved.

## 5. Stage 0 Verification Note

No packages were installed and no cloud commands were executed to accept terms, create projects, enable APIs, or provision databases as part of recording this ADR.
