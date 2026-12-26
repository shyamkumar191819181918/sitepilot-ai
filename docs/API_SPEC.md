# SitePilot AI — API Specification (Stage 4)

## Implemented Endpoints

| Method | Path | Auth | Status | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Active | Safe non-secret service configuration flags, stage label, and fair-use limits |
| `POST` | `/api/validate-url` | Public | Active | Zero-egress SSRF syntax, scheme, port, hostname, and literal IP range check |
| `GET` | `/api/auth/session` | Bearer / Cookie | Active (503 if unconfigured) | Returns verified Firebase user identity |
| `POST` | `/api/auth/session` | ID token body | Active (503 if unconfigured) | Verifies Firebase ID token and sets HttpOnly `sitepilot_session` cookie |
| `DELETE` | `/api/auth/session` | Public | Active | Clears session cookie |
| `GET` | `/api/sites` | Bearer / Cookie | Active (503 until DB connected) | Lists current user's sites |
| `POST` | `/api/sites` | Bearer / Cookie | Active (503 until DB connected) | Validates input + SSRF rules and creates a site |
| `GET` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Fetches one site owned by caller |
| `PATCH` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Updates name/URL with ownership check |
| `DELETE` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Deletes site with ownership check |
| `POST` | `/api/scans` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Validates SSRF/DNS, enforces daily quota, runs mobile/desktop/both PSI audits |
| `GET` | `/api/scans/:id` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Fetches scan status, category results, and normalised findings |
| `POST` | `/api/scans/:id/rescan` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Runs follow-up scan for owned scan target |
| `GET` | `/api/sites/:id/scans` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Lists scan history for owned website project |
| `GET` | `/api/findings/:id` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Fetches stored evidence for a single finding owned by caller |
| `GET` | `/api/findings/:id/explain` | Bearer / Cookie | Stage 3 (503 until Auth/DB connected) | Fetches latest stored AI/rule-fallback explanation (optional `?mode=simple\|developer`) and daily AI usage summary |
| `POST` | `/api/findings/:id/explain` | Bearer / Cookie + CSRF Origin | Stage 3 (503 until Auth/DB connected) | Generates evidence-grounded Gemini explanation (or rule fallback), Zod-validated, grounding-checked, mode-aware cached, quota- and burst-limited |
| `GET` | `/api/findings/:id/recommendations` | Bearer / Cookie | Stage 3 (503 until Auth/DB connected) | Fetches latest stored structured recommendations (`?mode=simple\|developer`) and daily AI usage summary |
| `POST` | `/api/findings/:id/recommendations` | Bearer / Cookie + CSRF Origin | Stage 3 (503 until Auth/DB connected) | Generates evidence-grounded structured recommendations (difficulty, qualitative benefit, steps, allowlisted doc links, locked scanner severity/priority) with deterministic fallback |
| `GET` | `/api/findings/:id/fix` | Bearer / Cookie | Stage 4 (503 until Auth/DB connected) | Lists fix proposals created for an owned finding |
| `POST` | `/api/findings/:id/fix` | Bearer / Cookie + CSRF Origin | Stage 4 (503 until Auth/DB connected) | Generates an evidence-grounded fix proposal (`recommendation` or `code_snippet`, never `repository_patch`), computes canonical SHA-256 `patchHash`, stores in `PENDING_APPROVAL`, returns `201` |
| `GET` | `/api/fixes` | Bearer / Cookie | Stage 4 (503 until Auth/DB connected) | Lists caller's fix proposals (optional `?status=` filter) |
| `GET` | `/api/fixes/:id` | Bearer / Cookie | Stage 4 (503 until Auth/DB connected) | Fetches a single owned fix proposal bundle including immutable `reviews` history |
| `POST` | `/api/fixes/:id/approve` | Bearer / Cookie + CSRF Origin | Stage 4 (503 until Auth/DB connected) | Transitions `PENDING_APPROVAL -> APPROVED` with required `expectedPatchHash` and `expectedVersion` verification; always returns `appliedToExternalSite: false` |
| `POST` | `/api/fixes/:id/reject` | Bearer / Cookie + CSRF Origin | Stage 4 (503 until Auth/DB connected) | Rejects `PENDING_APPROVAL -> REJECTED`, or revokes `APPROVED -> REJECTED` when `revoke: true`, `confirmed: true`, and `comment` (>= 3 chars) are provided (`decision: 'REVOKED'`); requires `expectedPatchHash` and `expectedVersion` |
| `POST` | `/api/fixes/:id/reopen` | Bearer / Cookie + CSRF Origin | Stage 4 (503 until Auth/DB connected) | Dedicated REST endpoint supporting the authorized `REJECTED -> PENDING_APPROVAL` transition; requires `expectedPatchHash`, `expectedVersion`, `confirmed: true`, and `comment` (>= 3 chars) (`decision: 'REOPENED'`) |

## Stage 3 Policies

- **CSRF defense-in-depth:** Cookie-authenticated `POST` requests without an explicit `Authorization: Bearer <token>` header must include a same-origin `Origin` header (`403 CSRF_ORIGIN_INVALID` if missing or cross-origin). Explicit Bearer-token flows remain supported for non-browser clients.
- **Quota charging:** Cached responses, deterministic-only fallback (`AI_PROVIDER=none`), and quota-exhausted fallbacks do **not** consume daily AI quota. Any external provider attempt (including an unsuccessful attempt that fails or degrades to fallback) **does** consume 1 daily AI quota credit.
- **Model errors:** HTTP `404` and model-specific HTTP `400` responses map to non-retryable `AI_MODEL_UNAVAILABLE` (`503`). Generic HTTP `400` responses map to `AI_UPSTREAM_ERROR` (`502`).

## Stage 4 Fix Approval Centre Policies

- **Initial status & MVP scope:** Every newly generated proposal enters `PENDING_APPROVAL` (`DRAFT` is reserved for a future explicit Save as Draft feature). MVP supports `recommendation` and `code_snippet` only; `repository_patch` is deferred.
- **External modification boundary:** Stage 4 is strictly a review and approval system. `POST /api/fixes/:id/approve` always returns `appliedToExternalSite: false`. No external website modification, code execution, GitHub integration, or PR creation occurs in Stage 4.
- **AI provider separation:** Only `POST /api/findings/:id/fix` constructs or requires an AI provider adapter. `GET /api/findings/:id/fix`, `GET /api/fixes`, `GET /api/fixes/:id`, `POST /api/fixes/:id/approve`, `POST /api/fixes/:id/reject`, and `POST /api/fixes/:id/reopen` operate independently of AI provider configuration.
- **Patch-hash integrity & optimistic concurrency (`expectedVersion`):** Every review endpoint (`approve`, `reject`, `reopen`) requires both `expectedPatchHash` (canonical SHA-256 `v2` hash covering the complete reviewable proposal content with indentation and `null` vs `""` preserved, verified via `crypto.timingSafeEqual`) and `expectedVersion` (integer `>= 1`). Stale hashes, stale versions (including reject-then-reopen `A-B-A` races), duplicate decisions, invalid status transitions, and concurrent conflicts return HTTP `409` (`PATCH_HASH_MISMATCH`, `CONCURRENT_CONFLICT`, `ALREADY_APPROVED`, `ALREADY_REJECTED`, `INVALID_STATE_TRANSITION`). Missing revoke/reopen confirmation or required reason returns HTTP `400` (`REVOKE_CONFIRMATION_REQUIRED`, `REASON_REQUIRED`).
- **Immutability & audit history:** Proposal contents, `proposal_type`, `assumptions_json`, `validation_json`, `patchHash`, `findingId`, and `userId` are immutable after creation; modifying code requires creating a new proposal. `fix_reviews` records are append-only (`APPROVED`, `REJECTED`, `REVOKED`, `REOPENED`), and `ON DELETE RESTRICT` prevents cascading deletion of review history.
- **Site/account archival & `DELETE /api/sites/:id` status (pending live DB):** `profiles.archived_at` and `sites.archived_at` in migration `0002` are **schema support only**; application-level archival endpoints and repository operations are **not yet implemented**. `DELETE /api/sites/:id` remains a **hard-delete** operation (`SiteRepository.deleteForUser`). Under `ON DELETE RESTRICT`, hard deletion may fail with PostgreSQL foreign-key violation `23503` when dependent records exist. Explicit `23503 -> 409` handling is **not yet implemented** and is required before enabling live PostgreSQL site deletion. Site/account archival must be implemented before enabling normal account or site deactivation against the retention-preserving schema. Review history remains append-only.
- **Request guard order & body cap:** Stage 4 `POST` handlers enforce: UUID validation → CSRF / Origin check (`403`) → Firebase authentication (`401`/`503`) → burst rate limiting (`429` + `Retry-After`) → streaming byte-bounded body read (`16,384` bytes, `413 PAYLOAD_TOO_LARGE`) → JSON parse (`400 INVALID_JSON`) → strict `.strict()` Zod validation (`400 VALIDATION_ERROR`) → business logic. Unused `forceRefresh` (create) and `confirmed` (approve) fields were removed.
- **Burst & daily quota behavior:** `POST /api/findings/:id/fix` uses `fixGenerateBurstLimiter` (`5 / 60s`) plus daily AI quota (external attempts only; quota-exhausted fallback uses deterministic rules). Note: if an external provider call succeeds but the subsequent repository write fails, the daily quota credit remains charged until a coordinated quota-accounting design exists. Review actions use `fixReviewBurstLimiter` (`15 / 60s`).
- **Dedicated reopen endpoint:** `POST /api/fixes/:id/reopen` provides an explicit, auditable, CSRF-protected REST route for the authorized `REJECTED -> PENDING_APPROVAL` transition.

- **Version-increment ownership (`fix_proposals.version`):** In `sql/migrations/0002_fix_approval_hardening.sql`, the `BEFORE UPDATE` trigger `trg_fix_proposals_content_immutable` owns `version` increments (`NEW.version := OLD.version + 1`). Direct PostgreSQL repository `UPDATE` statements must filter on `WHERE version = $expectedVersion` and must **not** separately increment `version = version + 1` in the `SET` clause. *(Tracked JSDoc cleanup: `src/lib/db/fix-repository.ts:64–69`.)*
- **ADR-0002 direct PostgreSQL runtime target (planned — NOT yet implemented):**
  - **Implemented today:** Route handlers, Zod validation, CSRF Origin guard, Firebase Admin auth verification, AI/scanner adapters, fix state machine, and repository **interfaces** (`src/lib/db/`) returning honest `503 Service Unavailable` (`DatabaseNotConfiguredError`) until concrete PostgreSQL repositories are implemented and connected.
  - **Planned direct PostgreSQL layer:** Concrete `pg` repositories (using `@google-cloud/cloud-sql-connector` and preferred automatic IAM database authentication on Google Cloud Run) executing every user-scoped operation in a single-client transaction with `SELECT set_config('app.current_user_id', $1, true)` plus explicit ownership predicates. Proposal transitions and corresponding `fix_reviews` inserts must run inside one ACID transaction.
  - **SQLSTATE-to-application-error mapping (planned):** Map PostgreSQL errors safely without exposing raw SQL or internal constraint text: `23503` (foreign-key violation under `ON DELETE RESTRICT`) → `409 Conflict` where required (including `DELETE /api/sites/:id` until archival endpoints replace hard delete), unique violations → `409 Conflict`, and serialization/deadlock failures → safe retry or `409 Conflict` (`CONCURRENT_CONFLICT`).
  - Firebase SQL Connect is deprecated/inactive per [ADR-0002](ADR-0002-direct-postgresql-data-access.md). No production Cloud SQL, IAM DB auth, Secret Manager bindings, or Cloud Run deployment exist as of 2026-12-26.

## Error Response Format

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Safe user-facing explanation"
  }
}
```

## Planned Future Endpoints (Stage 5 / V1.1 — NOT Implemented)

- `POST /api/github/connect` (GitHub App installation/binding; least-privilege tokens via Secret Manager references only)
- `POST /api/fixes/:id/pull-request` (dedicated branch + PR creation only after re-checking `APPROVED` status, `patchHash`, and `expectedVersion`; no direct default-branch push, no auto-merge, no auto-deploy, and no execution of untrusted repo code in Cloud Run)
