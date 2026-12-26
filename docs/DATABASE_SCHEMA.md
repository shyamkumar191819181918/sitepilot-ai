# SitePilot AI — PostgreSQL Database Schema (Stage 4 / ADR-0001 Aligned)

Primary database: **Cloud SQL for PostgreSQL** accessed via **Firebase SQL Connect** (**Firestore is not used**). See [ADR-0001](ADR-0001-technology-stack.md) for the accepted controlled-hybrid architecture.

Artifacts (all preserved unmodified by ADR-0001 acceptance):
- Initial SQL DDL migration (preserved unmodified): [`sql/migrations/0001_initial_schema.sql`](../sql/migrations/0001_initial_schema.sql)
- Stage 4 additive hardening migration (planning DDL): [`sql/migrations/0002_fix_approval_hardening.sql`](../sql/migrations/0002_fix_approval_hardening.sql)
- Firebase SQL Connect GraphQL schema plan: [`dataconnect/schema/schema.gql`](../dataconnect/schema/schema.gql)
- Firebase SQL Connect config placeholders: [`dataconnect/dataconnect.yaml`](../dataconnect/dataconnect.yaml)
- Firebase SQL Connect connector config: [`dataconnect/connector/connector.yaml`](../dataconnect/connector/connector.yaml)

## Controlled-Hybrid Migration Ownership (ADR-0001)

- **Single authoritative DDL owner:** All PostgreSQL DDL (tables, foreign keys, `ON DELETE RESTRICT`, `CHECK` constraints, PL/pgSQL trigger functions, `BEFORE TRUNCATE` triggers, and RLS policies) is owned by **one** migration process executing versioned files under `sql/migrations/`. Do **not** run `firebase dataconnect:sql:migrate` in parallel with `sql/migrations/`.
- **Migration runner pending:** The exact migration runner (for example, `psql --single-transaction -v ON_ERROR_STOP=1`, `node-pg-migrate`, or Flyway) has **not** been finalized and remains pending technical verification before live database provisioning.
- **Brownfield SQL Connect setup:** Linking an existing Cloud SQL for PostgreSQL instance requires the **Blaze plan**. Run `firebase dataconnect:sql:setup` and **decline** letting SQL Connect handle SQL migrations (assigns only `reader` and `writer` roles; skips creating `firebaseowner_<db_name>_<schema_name>` / `cloudsqlsuperuser`). Note: declining migrations and `NON_EMPTY_EXISTING_SQL_SCHEMA` are safeguards against accidental overwrites, **not** an IAM boundary against SQL Connect admins; restrict Cloud IAM accordingly.
- **Schema validation & `COMPATIBLE` caveat:** Configure `schemaValidation: "COMPATIBLE"` under `schema.datasource.postgresql` in `dataconnect/dataconnect.yaml` during the approved config update pass so undeclared schemas, tables, and columns are left unmodified. **Caveat:** If a PostgreSQL table contains a `NOT NULL` column omitted from `dataconnect/schema/schema.gql`, `COMPATIBLE` mode removes the `NOT NULL` constraint so connectors can still insert. Mirror every `NOT NULL` column from `0001` and `0002` accurately in `schema.gql`, and inspect `firebase dataconnect:sql:diff` as a drift check before any connector deployment.
- **Note on pending default & `schema.gql` alignment:** Both `dataconnect/schema/schema.gql` (`default(value: "DRAFT")`) and `sql/migrations/0001_initial_schema.sql` (`DEFAULT 'DRAFT'`) currently specify `DRAFT` as the default for `fix_proposals.status` (and `0002_fix_approval_hardening.sql` does not alter that column default), while `FixProposalService.generateProposal` explicitly inserts `PENDING_APPROVAL`. Updating `schema.gql` for Stage 4 additions (`version`, `archived_at`) and aligning the `PENDING_APPROVAL` default remain pending an approved schema/config pass.

## Core Relational Tables (11)

1. `profiles` — User identity (`id` = Firebase Auth UID, opaque string — **not** a UUID), `display_name`, timestamps (`archived_at` added in `0002`)
2. `sites` — Website projects owned by a user, `canonical_url` with unique `(user_id, canonical_url)` index (`archived_at` added in `0002`)
3. `scans` — Audit jobs (`queued` | `running` | `completed` | `failed`), device profile (`mobile` | `desktop`), safe failure messages
4. `scan_results` — Per-category scores (`NULL` allowed when engine omits score), source, mode (`lab` | `field` | `mixed`), metrics JSONB
5. `findings` — Normalised findings with `source_engine`, `rule_id`, severity, transparent priority & reason, evidence JSONB
6. `ai_explanations` — Validated JSON explanations tied to a `finding_id`, tracking provider, model, and fallback status
7. `fix_proposals` — Remediation proposals following the strict state machine (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SUBMITTED_FOR_REVIEW`, `CLOSED`, `FAILED`; MVP creates proposals in `PENDING_APPROVAL`), `version` added in `0002`
8. `fix_reviews` — Immutable approval/rejection/revocation/reopen records tied to `patch_hash_reviewed`
9. `github_connections` — Planned for Stage 5 / V1.1 only (GitHub App secret references only; never plaintext tokens; unused in MVP)
10. `activity_logs` — Security-relevant audit trail (no secrets or full page HTML)
11. `usage_limits` — Daily fair-use counters (`scan_count`, `ai_request_count`) with non-negative checks

## Stage 4 Additive Hardening (`0002_fix_approval_hardening.sql`)

- **Audit retention & deletion policy (`ON DELETE RESTRICT` + schema-only soft-delete columns):** `fix_reviews` is strictly append-only audit evidence. Every foreign key path that could cascade deletes into `fix_reviews` (`sites -> profiles`, `scans -> sites/profiles`, `findings -> scans`, `fix_proposals -> findings/profiles`, `fix_reviews -> fix_proposals/profiles`) is switched from `ON DELETE CASCADE` to `ON DELETE RESTRICT`.
  - `profiles.archived_at` and `sites.archived_at` are currently **schema support only**.
  - Application-level archival endpoints and repository operations have **not yet been implemented**.
  - Existing `DELETE /api/sites/:id` still performs a **hard delete** (`SiteRepository.deleteForUser`).
  - Once live PostgreSQL is connected, hard deletion of sites (or profiles) with dependent records may fail with PostgreSQL foreign-key violation `23503`.
  - Explicit `23503 -> 409 Conflict` handling is **required before enabling live PostgreSQL site deletion**, and site/account archival should be implemented before enabling normal account or site deactivation against this retention-preserving schema.
  - Review history (`fix_reviews`) must remain append-only.
- Expands `fix_reviews.decision` CHECK constraint to `('APPROVED', 'REJECTED', 'REVOKED', 'REOPENED')`.
- Adds `fix_reviews_patch_hash_reviewed_format_check` (`NOT VALID`, run `VALIDATE CONSTRAINT` after verifying legacy rows) and enforces in `trg_fix_reviews_owner_match` that `patch_hash_reviewed` matches `fix_proposals.patch_hash`.
- Adds optimistic-concurrency `version INTEGER NOT NULL DEFAULT 1` column and `fix_proposals_patch_hash_format_check` (`NOT VALID`) CHECK constraint to `fix_proposals`.
- Adds `trg_fix_reviews_immutable` (`BEFORE UPDATE OR DELETE ... FOR EACH ROW`) AND `trg_fix_reviews_no_truncate` (`BEFORE TRUNCATE ... FOR EACH STATEMENT`) on `fix_reviews`. **Privilege assumption:** application DB roles must NOT hold `TRUNCATE`, `TRIGGER`, `SUPERUSER`, or table-owner rights on `fix_reviews`.
- Replaces broad `FOR ALL` RLS policy on `fix_reviews` with explicit `fix_reviews_owner_select` (`FOR SELECT`) and `fix_reviews_owner_insert` (`FOR INSERT`).
- Adds cross-tenant ownership consistency triggers (`trg_fix_proposals_owner_match`, `trg_fix_reviews_owner_match`).
- **Immutability & single owner of `version` increments (`trg_fix_proposals_content_immutable`):** Prevents mutation of `patch_hash`, `patch_content`, `proposal_type`, `assumptions_json`, `validation_json`, `finding_id`, or `user_id` after creation, and sets `NEW.version := OLD.version + 1;`. **The trigger owns `version` increments.** SQL Connect mutations and Native SQL `UPDATE` statements must filter on `WHERE version = $expectedVersion` and must **not** also increment `version = version + 1` in the `SET` clause, ensuring a single owner for version increments and avoiding conflicting version-update logic between application and database layers. In triggerless test environments, version increments must be explicitly simulated by the test harness if required.
- **Transaction note:** `BEGIN`/`COMMIT` are intentionally omitted from `0002` because no migration runner is selected yet; manual execution via `psql` uses `psql --single-transaction -v ON_ERROR_STOP=1 -f sql/migrations/0002_fix_approval_hardening.sql`.
- **SQL Connect mutation model:** Stage 4 transitions can use `@transaction` multi-step mutations (`@check`, `@redact`) and/or Native SQL (`_execute`, `_executeReturningFirst` with positional `$1, $2` params and `{_expr: "auth.uid"}`; no `--` comments; no DDL). PostgreSQL RPC/stored functions are **not** automatically required unless live concurrency testing proves a need.

## Isolation Model (Distinct Layers — Do Not Conflate)

- **Firebase Authentication UID:** Opaque string verified server-side by Firebase Admin SDK.
- **SQL Connect `auth.uid` (CEL binding) & `@auth`/`@check`/`@redact`:** Primary request-layer authorization for connector operations (omitted `@auth` defaults to `NO_ACCESS`). Populated only on client or **impersonated** Admin SDK calls.
- **Firebase Admin SDK impersonation:** Un-impersonated `firebase-admin/data-connect` calls bypass `@auth` (including `NO_ACCESS`) and evaluate with `auth == null`. User-scoped server requests must pass `{ impersonate: { authClaims: { sub: verifiedUid, ... } } }` only after verifying the caller's token. No Supabase `service_role` concept applies.
- **PostgreSQL Row Level Security (RLS):** All 11 tables enable portable PostgreSQL RLS scoped by `current_setting('app.current_user_id', true)` (not a Supabase `auth.uid()` function). Because SQL Connect executes via its runtime service agent rather than automatically calling `SET LOCAL app.current_user_id`, RLS interaction with SQL Connect `reader`/`writer` roles **must be tested on a live database** before relying on RLS as an enforced barrier.

> **Status:** Planning DDL only. Neither `0001_initial_schema.sql` nor `0002_fix_approval_hardening.sql` has been applied to any live database yet. RLS, transactional locking, multi-connection concurrency, `COMPATIBLE` diff parity, trigger-owned `version` increments, and FK restriction behavior all remain **unverified** until Cloud SQL for PostgreSQL / Firebase SQL Connect is provisioned and tested.
