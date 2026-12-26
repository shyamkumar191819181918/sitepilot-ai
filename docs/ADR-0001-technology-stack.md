# ADR-0001: Technology Stack — Google Cloud & Firebase SQL Connect

- **Status:** Accepted (partially superseded by [ADR-0002](ADR-0002-direct-postgresql-data-access.md))
- **Date:** 2026-12-26
- **Deciders:** Project Owner (SitePilot AI)
- **Related Specification:** [SITEPILOT_MASTER_SPEC.md](SITEPILOT_MASTER_SPEC.md) (§9, §10, §11, §14, §16, §18)

> **Supersession Notice (2026-12-26 — [ADR-0002](ADR-0002-direct-postgresql-data-access.md)):**
> Firebase SQL Connect was the **originally accepted** relational data-access choice in this ADR. Following Stage 4.5 compatibility testing against a Flyway-managed PostgreSQL `18.7` database, **[ADR-0002](ADR-0002-direct-postgresql-data-access.md) supersedes ONLY the Firebase SQL Connect data-access component** of ADR-0001.
> - **Now accepted data-access layer:** Direct PostgreSQL via Node.js **`pg`** repositories and **`@google-cloud/cloud-sql-connector`** on Google Cloud Run, with **Flyway** as the sole authoritative DDL migration runner.
> - **Remaining in force from ADR-0001:** Next.js App Router, React, TypeScript, Tailwind CSS, **Firebase Authentication**, Firebase Admin SDK, **Cloud SQL for PostgreSQL**, **Google Cloud Run**, **Google Cloud Secret Manager**, server-side Gemini adapter, PageSpeed Insights / isolated workers, GitHub, and the planned Stage 5 **GitHub App**.
> - The historical ADR-0001 text below is preserved verbatim as an accurate decision record.

---

## 1. Context

`SITEPILOT_MASTER_SPEC.md` §9 originally proposed **Next.js + React + TypeScript + Tailwind CSS + Supabase Auth + PostgreSQL (via Supabase) + Netlify**, with a separate worker for long-running Lighthouse/Playwright scans and a server-side AI provider adapter.

Following completion of Stages 1–4 and architectural review, the project owner formally accepted consolidating hosting, authentication, relational persistence, and secret management on Google Cloud and Firebase, with a **GitHub App** planned for future Stage 5 repository integration.

Per `SITEPILOT_MASTER_SPEC.md` §0, this ADR records the approved departure from the original Supabase + Netlify baseline.

## 2. Decision

Adopt **Option A** — the following **accepted** target stack — while preserving Next.js, React, TypeScript, Tailwind CSS, and the relational PostgreSQL data model:

| Layer | Original Spec (§9) | Accepted Stack (ADR-0001) | Notes |
| --- | --- | --- | --- |
| Frontend framework | Next.js | **Next.js (App Router)** | Retained; `output: 'standalone'` configured |
| UI library | React | **React** | Retained |
| Language | TypeScript | **TypeScript (strict)** | Retained |
| Styling | Tailwind CSS | **Tailwind CSS** | Retained |
| Backend / API layer | Next.js Route Handlers / server-side services | **Next.js Route Handlers / server-side services** | Retained |
| Authentication | Supabase Auth | **Firebase Authentication** | Replaces Supabase Auth; server verifies ID tokens / session cookies via Firebase Admin SDK |
| Primary database | PostgreSQL through Supabase | **Cloud SQL for PostgreSQL** accessed via **Firebase SQL Connect** | Preserves relational schema (§11); **Firestore is NOT used as the primary database** |
| Web hosting | Netlify initially | **Google Cloud Run** | Replaces Netlify; runs Node.js container binding to `0.0.0.0:$PORT` |
| Secrets management | Platform env vars | **Google Cloud Secret Manager** | Server-side secret storage/injection for Cloud Run; never exposed to browser |
| Website analysis | PageSpeed Insights API + Lighthouse (+ axe-core/Playwright later) | **PageSpeed Insights API + Lighthouse** | Retained; long-running browser worker isolated from interactive requests |
| AI integration | Provider adapter (server-only) | **Google Gemini (`@google/genai`) + deterministic fallback** | Server-only; Zod-validated and grounding-checked (`store: false`) |
| Future GitHub integration (Stage 5) | Git / PR workflow | **GitHub App** | Least-privilege installation tokens; planned only (not configured or implemented) |
| Version control | Git + GitHub | **Git + GitHub** | Active private repository on branch `main` |

## 3. Firebase SQL Connect Architecture & Controlled-Hybrid Migration Ownership

SitePilot AI adopts a **controlled-hybrid** architecture so **Firebase SQL Connect** operates over **Cloud SQL for PostgreSQL** with **exactly one authoritative PostgreSQL DDL migration process**:

1. **Preserve official SQL Connect project layout:** Keep `dataconnect/dataconnect.yaml`, `dataconnect/schema/schema.gql`, and `dataconnect/connector/connector.yaml` (queries/mutations in `.gql` files; 800 KB source-file limit).
2. **Single DDL owner (no parallel schema managers):** All PostgreSQL DDL — tables, foreign keys, `ON DELETE RESTRICT`, `CHECK` constraints (including `^sha256:[a-f0-9]{64}$`), PL/pgSQL trigger functions, `BEFORE TRUNCATE` triggers, and RLS policies — is owned by **one** authoritative SQL migration process executing versioned files under `sql/migrations/` (`0001_initial_schema.sql`, `0002_fix_approval_hardening.sql`, and future additive migrations). Do **not** run `firebase dataconnect:sql:migrate` in parallel with `sql/migrations/`.
3. **Migration runner decision (pending technical verification):** The specific migration runner (for example, a transactional `psql --single-transaction -v ON_ERROR_STOP=1` wrapper, `node-pg-migrate`, Flyway, or another single-owner runner) has **not** been finalized yet and must be selected and verified before provisioning live database environments.
4. **Brownfield setup for existing Cloud SQL PostgreSQL:** Linking an existing Cloud SQL for PostgreSQL instance to Firebase SQL Connect requires the **Blaze plan**. During setup, run `firebase dataconnect:sql:setup` and **decline** letting SQL Connect handle SQL migrations. Declining assigns only `reader` and `writer` roles and skips creating `firebaseowner_<db_name>_<schema_name>` (which includes `cloudsqlsuperuser`).
   - **IAM boundary caveat:** Per official Firebase SQL Connect documentation, declining migrations in `firebase dataconnect:sql:setup` and the `NON_EMPTY_EXISTING_SQL_SCHEMA` check help prevent accidental overwrites; they are **not** a hard IAM boundary against principals holding SQL Connect admin permissions. Restrict project-level IAM accordingly.
5. **Schema validation mode & `COMPATIBLE` caveat:** Configure `schemaValidation: "COMPATIBLE"` under `schema.datasource.postgresql` in `dataconnect/dataconnect.yaml` (during the approved config update pass) so undeclared schemas, tables, and columns are not dropped.
   - **Important `COMPATIBLE` caveat:** If a PostgreSQL table contains a `NOT NULL` column omitted from `dataconnect/schema/schema.gql`, `COMPATIBLE` mode removes the `NOT NULL` constraint so connectors can still insert. Every `NOT NULL` column in `0001` and `0002` must therefore be mirrored accurately in `schema.gql`, and `firebase dataconnect:sql:diff` must be reviewed as a drift check before any connector deployment.
6. **Direct SQL grants & role separation:** Any approved direct Cloud SQL migration runner or maintenance client uses separate least-privilege credentials/IAM (`firebase dataconnect:sql:grant` where appropriate) rather than sharing runtime credentials.

## 4. Authentication, Authorization & Firebase Admin SDK Boundaries

Do not use Supabase/PostgREST terminology (such as `service_role` or Supabase `auth.uid()`) as Firebase SQL Connect concepts. Distinguish all five mechanisms explicitly:

1. **Firebase Authentication UID:** Opaque string user identifier (typically 28 characters, **not** a UUID) issued by Firebase Auth and verified server-side via Firebase Admin SDK (`verifyIdToken` / session cookie verification).
2. **SQL Connect `auth.uid` (CEL binding):** Server-provided alias for `request.auth.uid` inside `.gql` `@auth`, `@check`, filters, and Native SQL `{_expr: "auth.uid"}`. Populated **only** for client requests or **impersonated** Admin SDK calls.
3. **Connector authorization directives (`@auth`, `@check`, `@redact`):** Every deployed connector operation declares an explicit `@auth` level (`PUBLIC`, `USER_ANON`, `USER`, `USER_EMAIL_VERIFIED`, or `NO_ACCESS`; omitting `@auth` defaults to `NO_ACCESS`). Ownership checks compare resource owners to `auth.uid` and verify referenced records via `@check` + `@redact`.
4. **Firebase Admin SDK (`firebase-admin/data-connect`) & impersonation:**
   - **Un-impersonated calls bypass `@auth` (including `NO_ACCESS`)** and evaluate with `auth == null` (causing errors if an operation assumes `auth.uid` is set). They carry unrestricted database access through the SQL Connect service.
   - For every user-initiated Cloud Run API request, the backend **must** verify the caller's Firebase ID token or session cookie first, then invoke SQL Connect with `{ impersonate: { authClaims: { sub: verifiedUid, ... } } }` so connector `@auth` and `@check` directives are enforced. Never pass an unverified or request-body user ID into `impersonate`.
   - Un-impersonated Admin SDK calls are strictly limited to explicit `@auth(level: NO_ACCESS)` backend-only jobs, audited separately.
   - Never enable `includeDebugDetails: true` or return `errors[].extensions.debugDetails` to clients (may expose raw SQL, bound parameters, CEL expressions, and `@redact` fields).
5. **PostgreSQL Row Level Security (RLS):** Existing planning migrations (`0001`, `0002`) define portable PostgreSQL RLS scoped by `current_setting('app.current_user_id', true)` (not a Supabase built-in `auth.uid()` function). Because SQL Connect executes via its runtime service agent rather than automatically issuing `SET LOCAL app.current_user_id`, RLS interaction with SQL Connect `reader`/`writer` roles **must be live-tested** before treating PostgreSQL RLS as an enforced barrier.

## 5. Transaction & Version-Increment Ownership (Stage 4)

Stage 4 review transitions (`approve`, `reject`, `revoke`, `reopen`) must atomically verify `expectedVersion`, `expectedFromStatus`, and `expectedPatchHash`, update `fix_proposals.status`, increment `fix_proposals.version`, and insert an append-only `fix_reviews` record:

- **No automatic PostgreSQL RPC requirement:** Implement transitions using SQL Connect **`@transaction` multi-step mutations** with `@check` and `@redact` (`@check` on side-effect fields requires `@transaction`), and/or **Native SQL** root fields (`_execute` for data-modifying CTEs, `_executeReturningFirst` for single-row `UPDATE ... RETURNING` using positional `$1, $2` placeholders and `{_expr: "auth.uid"}`; no `--` line comments; no DDL). Introduce PostgreSQL stored functions/RPCs only if live concurrency testing proves a need.
- **Single owner for `fix_proposals.version` increments:** In `sql/migrations/0002_fix_approval_hardening.sql`, the `BEFORE UPDATE` trigger `trg_fix_proposals_content_immutable` (`prevent_fix_proposal_content_mutation()`) **owns** the version increment by executing `NEW.version := OLD.version + 1;`. Application queries and SQL Connect mutations **must** filter on `WHERE version = $expectedVersion` (optimistic lock) and **must NOT** separately increment `version = version + 1` in the `SET` clause. Single ownership prevents conflicting version-update logic and duplicate increment responsibilities across the application and database layers (note that with the trigger active, `BEFORE UPDATE` overwrites `NEW.version`; omitting `version = version + 1` in a triggerless test harness leaves `version` unchanged unless the harness explicitly simulates the trigger).
- **Error mapping & retries:** Map SQL Connect `ABORTED` (deadlock/serialization failure) cleanly to retry or `409 Conflict` per endpoint contract. Never blindly retry non-idempotent mutations after `DEADLINE_EXCEEDED` or unknown connection drops.
- **Unverified concurrency status:** Multi-connection locking, rollback, isolation level, and `A-B-A` stale-version rejection are **not yet verified** against live PostgreSQL or the SQL Connect emulator.

## 6. Hosting, Secret Manager & Stage 5 GitHub App Boundaries

- **Google Cloud Run:** Hosts the standalone Next.js runtime (`output: 'standalone'`), binding to `0.0.0.0:$PORT`, with zero application secrets baked into container images or `NEXT_PUBLIC_*` variables.
- **Google Cloud Secret Manager:** Stores server-side secrets (Gemini/AI API key, PageSpeed Insights API key, migration credentials if needed, and future Stage 5 GitHub App private key / client secret / webhook secret) injected into Cloud Run at runtime via least-privilege IAM.
- **Stage 5 (Planned only — NOT started):** Future repository integration uses a **GitHub App** with least-privilege installation permissions and short-lived installation tokens (storing only secret references in `github_connections.encrypted_token_reference`, never plaintext tokens). Stage 5 must re-verify approval status, `patchHash`, and `expectedVersion`, create a new branch and Pull Request only, **never push directly to default branches**, **never auto-merge**, **never auto-deploy**, and **never execute untrusted repository code inside the Cloud Run web server**.

## 7. Alternatives Considered

### Option B — Retain Supabase + PostgreSQL + Netlify (original §9)
- **Pros:** Matches original spec verbatim; turnkey email/password auth and built-in Supabase RLS helpers.
- **Cons:** Splits accounts, billing, IAM, and secrets across separate vendors outside Google Cloud.
- **Outcome:** Superseded by ADR-0001.

### Option C — Google Cloud with Firestore Enterprise (NoSQL)
- **Pros:** Low-friction serverless NoSQL setup.
- **Cons:** Departs from the approved relational PostgreSQL schema, foreign-key integrity rules, append-only audit triggers, and SQL migration design in `SITEPILOT_MASTER_SPEC.md` §11.
- **Outcome:** **Explicitly rejected** for primary data storage.

### Option D — SQL Connect Owning All DDL (`STRICT` Mode / `dataconnect:sql:migrate`)
- **Pros:** Single GraphQL authoring surface for simple CRUD schemas.
- **Cons:** `.gql` schema syntax cannot natively declare PL/pgSQL trigger functions, `BEFORE TRUNCATE` triggers, arbitrary regex `CHECK` constraints, or `ON DELETE RESTRICT` audit retention invariants required by Stage 4; `STRICT` mode drops undeclared DB objects.
- **Outcome:** Not selected; replaced by the controlled-hybrid model in §3.

## 8. Consequences & Current Infrastructure Limitations

### Positive
- Unified Google Cloud IAM, hosting (Cloud Run), database (Cloud SQL PostgreSQL + Firebase SQL Connect), auth (Firebase Auth), and secrets (Secret Manager).
- Preserves relational integrity, Stage 4 append-only audit history, and official `dataconnect/` project structure.
- Enforces strict least-privilege separation between verified user requests (impersonated Admin SDK) and privileged system operations (`NO_ACCESS`).

### Limitations & Unverified Items (Acceptance ≠ Provisioning)
1. **No live infrastructure provisioned yet:** As of 2026-12-26, no Cloud SQL instance, Firebase SQL Connect service, Firebase Auth project, Cloud Run deployment, Secret Manager binding, or GitHub App has been provisioned or connected.
2. **Unverified database guarantees:** Neither `0001_initial_schema.sql` nor `0002_fix_approval_hardening.sql` has been executed against live PostgreSQL. RLS interaction with SQL Connect, multi-connection transaction concurrency, trigger-owned `version` increments, and `firebase dataconnect:sql:diff` parity against `dataconnect/schema/schema.gql` remain unverified.
3. **Migration runner pending:** The single authoritative migration runner for `sql/migrations/` is intentionally undecided pending technical verification.
4. **Archival & hard-delete prerequisites:** `profiles.archived_at` and `sites.archived_at` in `0002` remain schema support only. `DELETE /api/sites/:id` remains hard-delete, and explicit PostgreSQL `23503 -> 409 Conflict` handling plus application-level archival endpoints must be implemented before enabling live deletion/deactivation.
5. **Other live verifications pending:** Live Firebase Auth, live Gemini API inference, and distributed burst rate limiting (currently single-process in-memory) remain unverified.
6. **Plan/tier constraints:** Linking an existing Cloud SQL instance to Firebase SQL Connect requires the Blaze plan; free-tier Cloud SQL instances lack private IP, backups, read replicas, and HA, and temporary onboarding databases expire and omit Native SQL and `@view`.
7. **Dual-file maintenance discipline:** Developers must keep `sql/migrations/` and `dataconnect/schema/schema.gql` aligned (including every `NOT NULL` column) to avoid `COMPATIBLE` constraint stripping or runtime drift.
