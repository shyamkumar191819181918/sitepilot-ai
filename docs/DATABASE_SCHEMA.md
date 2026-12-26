# SitePilot AI — PostgreSQL Database Schema (Stage 1 Plan)

Primary database: **PostgreSQL via Firebase SQL Connect** (no Firestore).

Artifacts:
- SQL DDL migration: [`sql/migrations/0001_initial_schema.sql`](../sql/migrations/0001_initial_schema.sql)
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
8. `fix_reviews` — Immutable approval/rejection records tied to `patch_hash_reviewed`
9. `github_connections` — Planned for V1.1 only (unused in MVP)
10. `activity_logs` — Security-relevant audit trail (no secrets or full page HTML)
11. `usage_limits` — Daily fair-use counters (`scan_count`, `ai_request_count`) with non-negative checks

## Isolation Model

All 11 tables enable portable PostgreSQL Row Level Security (RLS) scoped by `current_setting('app.current_user_id', true)`. In Stage 2+, every authenticated backend transaction sets `SET LOCAL app.current_user_id = '<verified-firebase-uid>';` derived solely from a verified Firebase ID token.

> **Status:** Planning DDL only. Not applied to any live database yet.
