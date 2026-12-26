# SitePilot AI — PostgreSQL Database Schema (Stage 4 / ADR-0002 Aligned)

Primary database: **Cloud SQL for PostgreSQL** accessed directly via **Node.js `pg` repositories** (and **`@google-cloud/cloud-sql-connector`** on Google Cloud Run) — **Firestore is not used**. See [ADR-0002](ADR-0002-direct-postgresql-data-access.md) (which supersedes only the Firebase SQL Connect data-access component of [ADR-0001](ADR-0001-technology-stack.md)).

Artifacts:
- Initial SQL DDL migration (committed, preserved unmodified): [`sql/migrations/0001_initial_schema.sql`](../sql/migrations/0001_initial_schema.sql)
- Stage 4 additive hardening migration (committed, preserved unmodified): [`sql/migrations/0002_fix_approval_hardening.sql`](../sql/migrations/0002_fix_approval_hardening.sql)
- Stage 4.5 additive discriminator migration (**pending, uncommitted local migration** — validated on disposable PostgreSQL `18.7` via Flyway `13.14.0`; awaits separate commit approval): [`sql/migrations/0003_ai_explanation_discriminators.sql`](../sql/migrations/0003_ai_explanation_discriminators.sql)
- Deprecated / inactive planning artifacts (preserved untouched pending separate cleanup approval; **do not use for active schema migrations or application access**): `dataconnect/schema/schema.gql`, `dataconnect/dataconnect.yaml`, `dataconnect/connector/connector.yaml`

## Flyway Migration Ownership (ADR-0002)

- **Sole authoritative DDL owner:** **Flyway** (`flyway/flyway:13.14.0` tested locally against disposable PostgreSQL `18.7` retaining existing `0001_`/`0002_`/`0003_` filenames without renaming) owns all PostgreSQL DDL under `sql/migrations/`: tables, columns, primary/foreign/unique constraints (including `ON DELETE RESTRICT`), custom `CHECK` constraints, indexes, PostgreSQL functions and triggers, RLS policies, extensions, and database defaults.
- **No competing migration systems:** Firebase SQL Connect is deprecated/inactive after Stage 4.5 Task 3B testing proved SQL Connect emulator `3.4.32` (`schemaValidation: "COMPATIBLE"`) stripped 21 custom `CHECK` constraints, downgraded 8 `ON DELETE RESTRICT` foreign keys to `ON DELETE CASCADE`, removed timestamp and JSONB defaults, rewrote UUID defaults, and added 13 duplicate indexes while `flyway validate` still passed. Do **not** run `firebase dataconnect:sql:migrate` against Flyway-managed databases.
- **Migration immutability & role separation:** Previously applied migration files must not be silently rewritten. Application runtime database identities must **not** hold DDL privileges.
- **Pending migration `0003` (uncommitted):** Adds `ai_explanations.mode` (`TEXT NOT NULL DEFAULT 'simple'`, `CHECK (mode IN ('simple', 'developer'))`), `ai_explanations.artifact_type` (`TEXT NOT NULL DEFAULT 'explanation'`, `CHECK (artifact_type IN ('explanation', 'recommendations'))`), composite index `idx_ai_explanations_finding_artifact_mode_created`, and updates `fix_proposals.status` database default from `'DRAFT'` to `'PENDING_APPROVAL'` (keeping `'DRAFT'` allowed in the `CHECK` constraint and leaving `trg_fix_proposals_content_immutable` untouched as sole `version` increment owner). Remains an uncommitted local file until separately approved.

## Core Relational Tables (11)

1. `profiles` — User identity (`id` = Firebase Auth UID, opaque string — **not** a UUID), `display_name`, timestamps (`archived_at` added in `0002`)
2. `sites` — Website projects owned by a user, `canonical_url` with unique `(user_id, canonical_url)` index (`archived_at` added in `0002`)
3. `scans` — Audit jobs (`queued` | `running` | `completed` | `failed`), device profile (`mobile` | `desktop`), safe failure messages
4. `scan_results` — Per-category scores (`NULL` allowed when engine omits score), source, mode (`lab` | `field` | `mixed`), metrics JSONB
5. `findings` — Normalised findings with `source_engine`, `rule_id`, severity, transparent priority & reason, evidence JSONB
6. `ai_explanations` — Validated JSON explanations/recommendations tied to a `finding_id`, tracking provider, model, and fallback status (`mode` and `artifact_type` added in pending uncommitted `0003`)
7. `fix_proposals` — Remediation proposals following the strict state machine (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SUBMITTED_FOR_REVIEW`, `CLOSED`, `FAILED`; MVP creates proposals in `PENDING_APPROVAL`; `0001` defaulted to `'DRAFT'`, pending uncommitted `0003` changes default to `'PENDING_APPROVAL'`), `version` added in `0002`
8. `fix_reviews` — Immutable approval/rejection/revocation/reopen records tied to `patch_hash_reviewed`
9. `github_connections` — Planned for Stage 5 / V1.1 only (GitHub App secret references only; never plaintext tokens; unused in MVP)
10. `activity_logs` — Security-relevant audit trail (no secrets or full page HTML)
11. `usage_limits` — Daily fair-use counters (`scan_count`, `ai_request_count`) with non-negative checks

## Stage 4 Additive Hardening (`0002_fix_approval_hardening.sql`)

- **Audit retention & deletion policy (`ON DELETE RESTRICT` + schema-only soft-delete columns):** `fix_reviews` is strictly append-only audit evidence. Every foreign key path that could cascade deletes into `fix_reviews` (`sites -> profiles`, `scans -> sites/profiles`, `findings -> scans`, `fix_proposals -> findings/profiles`, `fix_reviews -> fix_proposals/profiles`) is switched from `ON DELETE CASCADE` to `ON DELETE RESTRICT`.
  - `profiles.archived_at` and `sites.archived_at` are currently **schema support only**.
  - Application-level archival endpoints and repository operations have **not yet been implemented**.
  - Existing `DELETE /api/sites/:id` still performs a **hard delete** (`SiteRepository.deleteForUser`).
  - Once live PostgreSQL is connected, hard deletion of sites (or profiles) with dependent records may fail with PostgreSQL foreign-key violation SQLSTATE `23503`.
  - Explicit `23503 -> 409 Conflict` handling is **required before enabling live PostgreSQL site deletion**, and site/account archival should be implemented before enabling normal account or site deactivation against this retention-preserving schema.
  - Review history (`fix_reviews`) must remain append-only.
- Expands `fix_reviews.decision` CHECK constraint to `('APPROVED', 'REJECTED', 'REVOKED', 'REOPENED')`.
- Adds `fix_reviews_patch_hash_reviewed_format_check` (`NOT VALID`, run `VALIDATE CONSTRAINT` after verifying legacy rows) and enforces in `trg_fix_reviews_owner_match` that `patch_hash_reviewed` matches `fix_proposals.patch_hash`.
- Adds optimistic-concurrency `version INTEGER NOT NULL DEFAULT 1` column and `fix_proposals_patch_hash_format_check` (`NOT VALID`) CHECK constraint to `fix_proposals`.
- Adds `trg_fix_reviews_immutable` (`BEFORE UPDATE OR DELETE ... FOR EACH ROW`) AND `trg_fix_reviews_no_truncate` (`BEFORE TRUNCATE ... FOR EACH STATEMENT`) on `fix_reviews`. **Privilege requirement:** application DB roles must NOT hold `TRUNCATE`, `TRIGGER`, `SUPERUSER`, `BYPASSRLS`, or table-owner rights on `fix_reviews`.
- Replaces broad `FOR ALL` RLS policy on `fix_reviews` with explicit `fix_reviews_owner_select` (`FOR SELECT`) and `fix_reviews_owner_insert` (`FOR INSERT`).
- Adds cross-tenant ownership consistency triggers (`trg_fix_proposals_owner_match`, `trg_fix_reviews_owner_match`).
- **Immutability & single owner of `version` increments (`trg_fix_proposals_content_immutable`):** Prevents mutation of `patch_hash`, `patch_content`, `proposal_type`, `assumptions_json`, `validation_json`, `finding_id`, or `user_id` after creation, and sets `NEW.version := OLD.version + 1;`. **The trigger owns `version` increments.** Application SQL `UPDATE` statements must filter on `WHERE version = $expectedVersion` and must **not** also increment `version = version + 1` in the `SET` clause, ensuring a single owner for version increments and avoiding conflicting version-update logic between application and database layers. In triggerless test environments, version increments must be explicitly simulated by the test harness if required. *(Tracked cleanup: the pre-existing JSDoc comment in `src/lib/db/fix-repository.ts` lines 64–69 still mentions incrementing `version` by 1 and will be corrected during repository implementation.)*
- **Transaction note:** `BEGIN`/`COMMIT` are omitted from `0002`; Flyway executes migrations transactionally against PostgreSQL (manual execution via `psql` would require `--single-transaction -v ON_ERROR_STOP=1`).

## PostgreSQL RLS Identity & Repository Transaction Requirements

- **Firebase Authentication UID:** Opaque string verified server-side by Firebase Admin SDK (`verifyIdToken` / session cookie verification). Never trust client-supplied `user_id` values.
- **Transaction helper (planned):** Every user-scoped repository operation runs inside an explicit transaction on a **single checked-out `pg` client** and sets the transaction-local identity using a parameterized call:

  ```sql
  SELECT set_config('app.current_user_id', $1, true)
  ```

  Execute all queries for the operation on that same client, then commit or roll back and release the client.
- **Authoritative RLS + explicit ownership predicates:** All 11 application tables enable portable PostgreSQL RLS scoped by `current_setting('app.current_user_id', true)`. The runtime role must be a **non-superuser, non-table-owner, non-`BYPASSRLS`** role. Repository queries must **also** include explicit ownership predicates (`WHERE user_id = $...` / parent-join ownership checks) as defense-in-depth.
- **Atomic repository operations (planned):**
  - `ProfileRepository` — idempotent `profiles` upsert on authenticated access.
  - `SiteRepository` — ownership-scoped CRUD + `23503 -> 409 Conflict` mapping + future `archived_at` soft archival.
  - `ScanRepository` — atomic `completeScanWithResults` (`scans` + `scan_results` + `findings`) and atomic `usage_limits` daily increments.
  - `AIExplanationRepository` / `AIRecommendationsRepository` — `mode` + `artifact_type` filtered lookups (using pending `0003` index) and atomic `usage_limits` increments.
  - `FixProposalRepository` — atomic `transitionProposalWithReview` verifying `expectedFromStatus`, `expectedVersion`, and `expectedPatchHash` (via `SELECT ... FOR UPDATE` and/or conditional `UPDATE`), relying on `trg_fix_proposals_content_immutable` for the `version` increment, inserting the append-only `fix_reviews` record, and logging `activity_logs` inside the same transaction.
- **Error mapping:** All SQL must be parameterized. Map SQLSTATE errors (including `23503` FK violations, unique violations, and deadlock/serialization failures) to safe application errors without exposing raw SQL or internal database details.

> **Status:** `0001`–`0003` have been validated only against a disposable local PostgreSQL `18.7` container via Flyway `13.14.0` (with `0003` still uncommitted). Concrete direct PostgreSQL repositories have **not** been implemented, no production Cloud SQL database has been provisioned, and live non-owner RLS, transaction concurrency, trigger-owned `version` increments under concurrent connections, and automatic IAM database authentication remain **unverified** as of 2026-12-26.
