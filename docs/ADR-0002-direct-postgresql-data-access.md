# ADR-0002: Direct PostgreSQL Data Access Architecture

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision Owner:** Project Owner (SitePilot AI)
- **Related Decision:** [ADR-0001](ADR-0001-technology-stack.md)
- **Supersedes:** Firebase SQL Connect data-access component of ADR-0001 only

---

## 1. Context

[ADR-0001](ADR-0001-technology-stack.md) established the approved Google Cloud and Firebase platform stack (Firebase Authentication, Cloud SQL for PostgreSQL, Google Cloud Run, Google Cloud Secret Manager, and a future GitHub App) and initially selected **Firebase SQL Connect** as the relational data-access layer over Cloud SQL for PostgreSQL.

During Stage 4.5, controlled compatibility testing demonstrated that **Firebase SQL Connect emulator `3.4.32`** automatically modified a Flyway-managed **PostgreSQL `18.7`** database, even with `schemaValidation: "COMPATIBLE"`:

- **21 custom `CHECK` constraints removed** (including patch-hash regex checks, decision/mode/artifact/status/version checks, and scanner bounds).
- **8 `ON DELETE RESTRICT` foreign keys changed to `ON DELETE CASCADE`** (breaking the Stage 4 append-only review-history retention policy from `sql/migrations/0002_fix_approval_hardening.sql`).
- **Existing timestamp and JSONB defaults removed** (15 `TIMESTAMPTZ` `now()` defaults and 7 `JSONB` defaults dropped to `NULL`).
- **UUID defaults changed** (10 primary-key defaults rewritten from `gen_random_uuid()` to `uuid_generate_v4()`).
- **13 duplicate indexes created** (`*Id_idx` duplicates alongside existing indexes).

Meanwhile, `flyway validate` continued to pass despite the live schema drift. The test was performed exclusively against disposable local infrastructure (Docker); no cloud or production database was accessed. Subsequent Task 3C compile-only checks also confirmed that SQL Connect has no `onDelete: RESTRICT` argument on `@ref` and no field-level `CHECK` constraint directive on `@table`.

SitePilot AI requires:

- Native PostgreSQL transaction control (multi-table scan completion, atomic usage quota increments, atomic proposal transitions + review inserts).
- PostgreSQL Row Level Security (RLS) scoped by transaction-local identity.
- Append-only review history (`fix_reviews`) protected by `ON DELETE RESTRICT` and `UPDATE`/`DELETE`/`TRUNCATE` triggers.
- Trigger-owned `fix_proposals.version` increments (`trg_fix_proposals_content_immutable`).
- Optimistic concurrency (`expectedVersion`, expected status, and `expectedPatchHash`).
- Predictable SQL error handling (including mapping SQLSTATE `23503` to `409 Conflict` where required).

Existing Next.js API routes already communicate exclusively through server-side TypeScript repository interfaces (`src/lib/db/`).

## 2. Decision

SitePilot AI adopts **Option B — Direct PostgreSQL Data Access on Google Cloud Run** through server-side TypeScript repositories.

**Firebase SQL Connect is no longer part of the active application data-access architecture.** It is deprecated/inactive for SitePilot AI. Existing `dataconnect/` files are not deleted or modified in this documentation pass; their actual removal or archival requires separate cleanup approval. The Stage 4.5 investigation and Task 3B compatibility findings remain preserved as engineering history.

### Approved Stack

| Layer | Technology |
| --- | --- |
| Application | Next.js App Router |
| Language | TypeScript |
| Authentication | Firebase Authentication |
| Server authentication | Firebase Admin SDK |
| Database | Cloud SQL PostgreSQL |
| PostgreSQL driver | Node.js `pg` |
| Cloud connectivity | `@google-cloud/cloud-sql-connector` |
| Migration runner | Flyway |
| Hosting | Google Cloud Run |
| Secrets | Google Cloud Secret Manager |
| AI | Server-side Gemini adapter |
| Scanning | PageSpeed Insights and isolated workers |
| Source control | GitHub |
| Future integration | GitHub App |

*(All other accepted ADR-0001 decisions remain in force; Firestore remains rejected as the primary database.)*

## 3. Database Migration Ownership

**Flyway** is the sole authoritative owner of production PostgreSQL DDL under `sql/migrations/` (verified locally in Stage 4.5 Tasks 1–2 using `flyway/flyway:13.14.0` against disposable PostgreSQL `18.7`, retaining existing `0001_`/`0002_`/`0003_` filenames without renaming).

Flyway owns:

- Tables and columns.
- Primary, foreign, and unique constraints (including `ON DELETE RESTRICT`).
- Custom `CHECK` constraints (including `NOT VALID` validation lifecycle).
- Indexes.
- PostgreSQL functions and triggers.
- RLS policies.
- Extensions and database defaults.

Rules:

- Application runtime identities **must not** have DDL privileges.
- Previously applied migration files **must not** be silently rewritten.
- Firebase SQL Connect **must not** be used as a competing migration system.
- `sql/migrations/0003_ai_explanation_discriminators.sql` currently remains an uncommitted, pending local migration created during Stage 4.5 Task 2 and validated only on disposable local PostgreSQL `18.7`; it awaits separate commit approval.

## 4. PostgreSQL Connectivity

- **Local development and tests:** Use Node.js `pg` against disposable PostgreSQL databases (via `DATABASE_URL`).
- **Cloud Run production connectivity (planned — not yet provisioned or verified):**
  - `pg` for connection pooling and parameterized queries.
  - `@google-cloud/cloud-sql-connector` (Cloud SQL Node.js Connector).
  - Application Default Credentials (ADC) from the attached Cloud Run service account.
  - **Automatic IAM database authentication** as the preferred production approach, subject to staging verification (eliminating static runtime DB passwords).
  - Appropriate network connectivity (private/authorized Cloud SQL access) and bounded connection pools aligned with Cloud Run scaling and Cloud SQL connection limits.

None of these production cloud services, connectors, IAM database users, or pools have been provisioned or verified as of 2026-12-26.

## 5. Authentication and Tenant Isolation

**Firebase Authentication** remains the authoritative identity provider. Every protected server request must:

1. Verify the Firebase ID token or HttpOnly session cookie through Firebase Admin SDK.
2. Obtain the verified Firebase UID (opaque string — **not** a UUID).
3. Execute user-scoped PostgreSQL operations inside a transaction.
4. Set the transaction-local identity using a **parameterized** operation:

   ```sql
   SELECT set_config('app.current_user_id', $1, true)
   ```

5. Execute all queries for that transaction on the **same checked-out PostgreSQL client**.
6. Commit or roll back the transaction and release the client back to the pool.

Requirements:

- The runtime database role **must not** be a superuser, table owner, or `BYPASSRLS` role.
- Existing PostgreSQL RLS policies (scoped via `current_setting('app.current_user_id', true)`) remain authoritative.
- Repository queries **must also** include explicit ownership predicates (`WHERE user_id = $...` / parent-join ownership checks) as defense-in-depth.
- Never trust client-supplied `user_id` values.

## 6. IAM and Database Privileges

Maintain separate identities for:

1. **Cloud Run runtime identity:** Least-privilege DML-only PostgreSQL role (no DDL, no `SUPERUSER`, no `BYPASSRLS`, no table ownership, and no `TRUNCATE`/`DELETE`/`UPDATE` on `fix_reviews` as defense-in-depth alongside triggers).
2. **Flyway migration / deployment identity:** Authorized solely for schema changes under `sql/migrations/` in controlled deployment/maintenance workflows.
3. **Authorized development operations:** Scoped non-production access; developers do not share production migration or runtime credentials.

Automatic IAM database authentication requires appropriate Cloud SQL IAM permissions (such as `roles/cloudsql.client` and `roles/cloudsql.instanceUser` as needed for IAM auth), a matching Cloud SQL IAM database user, and explicit PostgreSQL `GRANT` statements. Exact IAM bindings remain pending provisioning and staging verification.

## 7. Transactions and Concurrency

Direct PostgreSQL repositories must support:

- Atomic scan completion (`scans` status transition + `scan_results` + `findings`).
- Atomic usage quota increments (`usage_limits`).
- Idempotent profile creation (`profiles` bootstrap on authenticated access).
- Ownership-scoped CRUD and lookups.
- Optimistic concurrency (`expectedVersion`).
- Fix proposal approval, rejection, revocation, and reopening.
- Append-only review history (`fix_reviews`).
- Activity logging (`activity_logs`).

Stage 4 invariants:

- Fix proposal transitions (`approve`, `reject`, `revoke`, `reopen`) must retain `expectedVersion`, expected status (`expectedFromStatus`), and `expectedPatchHash` verification inside the transaction (using `SELECT ... FOR UPDATE` and/or conditional `UPDATE`).
- The existing `BEFORE UPDATE` trigger **`trg_fix_proposals_content_immutable`** (`sql/migrations/0002_fix_approval_hardening.sql`) remains the **sole owner** of `fix_proposals.version` increments (`NEW.version := OLD.version + 1;`).
- Application SQL **must not** independently increment `version` in the `SET` clause.
- Each proposal transition and its corresponding `fix_reviews` insert (plus `activity_logs` write) must execute inside a **single ACID transaction** on the same client.

> **Tracked JSDoc cleanup (source file not modified in this task):** The pre-existing JSDoc comment in `src/lib/db/fix-repository.ts` (lines 64–69) still mentions "incrementing `version` by 1". It must be updated during the future PostgreSQL repository implementation task to reflect trigger-owned increments exclusively.

## 8. Repository Architecture

Retain existing TypeScript repository interfaces where practical. Plan concrete PostgreSQL repository implementations for:

- **Profiles** (new interface + implementation for idempotent `profiles` upsert).
- **Sites** (`SiteRepository`).
- **Scans** (`ScanRepository`).
- **AI explanations** (`AIExplanationRepository`).
- **AI recommendations** (`AIRecommendationsRepository`).
- **Fix proposals** (`FixProposalRepository`).

Rules:

- **All SQL must be parameterized** (`$1, $2, ...`); never interpolate user input into SQL text.
- Map PostgreSQL errors into safe application errors without leaking raw SQL, constraints, or stack traces.
- Map SQLSTATE **`23503`** (foreign-key violation under `ON DELETE RESTRICT`) to an appropriate application-level conflict (`409 Conflict`) where required (including `DELETE /api/sites/:id` until archival endpoints replace hard delete).
- Use `profiles.archived_at` and `sites.archived_at` (introduced in `0002`) for the planned soft-archival workflow.

## 9. Secrets and Configuration

- **Google Cloud Secret Manager** remains the approved production secrets system (AI keys, PageSpeed key, migration-only credentials if applicable, and future Stage 5 GitHub App credentials).
- Local disposable testing and development may use `DATABASE_URL` with `pg`.
- Production runtime configuration **must not** require migration-only credentials.
- Never expose database credentials, connection strings, tokens, SQL statements, or internal database errors through browser bundles, API responses, or `/api/health`.

## 10. Alternatives Considered

- **Firebase SQL Connect (primary data-access layer):** Rejected due to the observed Stage 4.5 Task 3B destructive auto-migration risks (`CHECK` constraint removal, `RESTRICT` → `CASCADE` downgrade, default stripping, duplicate indexes while `flyway validate` remained green), lack of `onDelete: RESTRICT` / `CHECK` DDL directives, the fact that declining `dataconnect:sql:setup` migrations is not an IAM boundary against SQL Connect admins, and the added dual-schema synchronization and deployment complexity.
- **Hybrid SQL Connect and direct PostgreSQL:** Not selected because it introduces two database access paths, two authentication/authorization models, and split transaction responsibilities.
- **Supabase and Netlify:** Remain superseded by [ADR-0001](ADR-0001-technology-stack.md).
- **Firestore (primary relational database):** Remains explicitly rejected.

## 11. Consequences

### Benefits

- One authoritative PostgreSQL schema source (`sql/migrations/` managed by Flyway).
- Native PostgreSQL `CHECK` constraints, `ON DELETE RESTRICT` foreign keys, defaults, and triggers preserved verbatim.
- Direct ACID transaction, row-locking (`SELECT ... FOR UPDATE`), and optimistic concurrency control.
- Full compatibility with existing PostgreSQL RLS policies via transaction-local `set_config('app.current_user_id', $1, true)`.
- Precise PostgreSQL SQLSTATE error handling (including `23503 -> 409 Conflict`, unique violations, and serialization/deadlock errors).
- Reduced schema synchronization and deployment complexity (no GraphQL schema mirroring or SQL Connect admin privilege surface).

### Trade-offs

- The team must maintain connection pooling and concrete PostgreSQL repository implementations directly.
- Transaction handling, client checkout/release hygiene, and parameterized SQL correctness are explicit application responsibilities.
- Cloud SQL connection limits require careful pool sizing across Cloud Run instances.
- Real PostgreSQL integration testing (using a non-owner runtime role) is mandatory.
- IAM database authentication, service-account grants, and Cloud Run VPC/connector networking require explicit configuration and verification.

## 12. Implementation Sequence

1. Align architecture documentation (this task — ADR-0002 documentation pass).
2. Review and separately commit `sql/migrations/0003_ai_explanation_discriminators.sql`.
3. Approve and add `pg` (plus `@types/pg`) and `@google-cloud/cloud-sql-connector` dependencies in a future task.
4. Implement the PostgreSQL connection pool and transaction-local RLS helper (`SELECT set_config('app.current_user_id', $1, true)`).
5. Implement concrete PostgreSQL repositories (and fix the stale JSDoc note in `src/lib/db/fix-repository.ts`).
6. Add idempotent profile bootstrap and `archived_at` soft-archival handling (plus `23503 -> 409` handling).
7. Add real PostgreSQL integration and concurrency tests (disposable PostgreSQL 18 migrated with Flyway `0001`–`0003`).
8. Verify security and RLS isolation using a non-owner, non-superuser, non-`BYPASSRLS` runtime role.
9. Complete local testing (`typecheck`, `lint`, unit + integration tests, `build`, `npm audit`, `git diff --check`).
10. Obtain separate explicit approval before cloud provisioning or production deployment.

Stage 5 (GitHub App & Pull Request workflow) remains **planned** and must not begin until the database integration foundation is verified.

## 13. Unverified Boundaries

As of 2026-12-26:

- Production Cloud SQL for PostgreSQL is **not provisioned**.
- Automatic IAM database authentication has **not been tested**.
- Google Cloud Run has **not been deployed**.
- Google Cloud Secret Manager bindings **do not exist yet**.
- Direct PostgreSQL repositories (and pool/transaction helper) have **not been implemented**.
- PostgreSQL RLS still needs **real non-owner runtime role verification** (including cross-tenant isolation and `fix_reviews` immutability).
- Connection pool sizing and Cloud Run autoscaling behavior remain **untested**.

## 14. Decision Summary

SitePilot AI adopts **direct PostgreSQL access through Node.js `pg` repositories on Google Cloud Run** (with `@google-cloud/cloud-sql-connector` planned for Cloud Run connectivity), retains **Firebase Authentication** (verified via Firebase Admin SDK), and uses **Flyway** as the sole authoritative DDL migration owner.

Only the Firebase SQL Connect data-access component of [ADR-0001](ADR-0001-technology-stack.md) is superseded. All other accepted ADR-0001 decisions remain in force.
