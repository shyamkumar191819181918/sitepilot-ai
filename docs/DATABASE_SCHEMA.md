# SitePilot AI — PostgreSQL Database Schema (Stage 4 Plan)

Primary database: **PostgreSQL via Firebase SQL Connect** (no Firestore).

Artifacts:
- Initial SQL DDL migration (preserved unmodified): [`sql/migrations/0001_initial_schema.sql`](../sql/migrations/0001_initial_schema.sql)
- Stage 4 additive hardening migration (planning DDL): [`sql/migrations/0002_fix_approval_hardening.sql`](../sql/migrations/0002_fix_approval_hardening.sql)
- Firebase SQL Connect GraphQL plan: [`dataconnect/schema/schema.gql`](../dataconnect/schema/schema.gql)
- Firebase SQL Connect config placeholders: [`dataconnect/dataconnect.yaml`](../dataconnect/dataconnect.yaml)

## Core Relational Tables (11)

1. `profiles` — User identity (`id` = Firebase Auth UID), `display_name`, timestamps
2. `sites` — Website projects owned by a user, `canonical_url` with unique `(user_id, canonical_url)` index
3. `scans` — Audit jobs (`queued` | `running` | `completed` | `failed`), device profile (`mobile` | `desktop`), safe failure messages
4. `scan_results` — Per-category scores (`NULL` allowed when engine omits score), source, mode (`lab` | `field` | `mixed`), metrics JSONB
5. `findings` — Normalised findings with `source_engine`, `rule_id`, severity, transparent priority & reason, evidence JSONB
6. `ai_explanations` — Validated JSON explanations tied to a `finding_id`, tracking provider, model, and fallback status
7. `fix_proposals` — Remediation proposals following the strict state machine (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SUBMITTED_FOR_REVIEW`, `CLOSED`, `FAILED`)
8. `fix_reviews` — Immutable approval/rejection/revocation/reopen records tied to `patch_hash_reviewed`
9. `github_connections` — Planned for V1.1 only (unused in MVP)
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
- Adds `trg_fix_proposals_content_immutable` trigger preventing mutation of `patch_hash`, `patch_content`, `proposal_type`, `assumptions_json`, `validation_json`, `finding_id`, or `user_id` after creation and auto-incrementing `version`.
- **Transaction note:** `BEGIN`/`COMMIT` are intentionally omitted because no migration runner is configured yet; manual execution via `psql` should use `psql --single-transaction -v ON_ERROR_STOP=1 -f sql/migrations/0002_fix_approval_hardening.sql`.

## Isolation Model

All 11 tables enable portable PostgreSQL Row Level Security (RLS) scoped by `current_setting('app.current_user_id', true)`. Every authenticated backend transaction sets `SET LOCAL app.current_user_id = '<verified-firebase-uid>';` derived solely from a verified Firebase ID token.

> **Status:** Planning DDL only. Neither `0001_initial_schema.sql` nor `0002_fix_approval_hardening.sql` has been applied to any live database yet. RLS, transactional locking, FK restriction behavior, and triggers remain unverified until PostgreSQL / Firebase SQL Connect is provisioned.
