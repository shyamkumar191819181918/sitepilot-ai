-- =============================================================================
-- SitePilot AI — Stage 4.5 Additive Migration 0003 (PLANNING DDL ONLY)
-- =============================================================================
-- Preserves sql/migrations/0001_initial_schema.sql and
-- sql/migrations/0002_fix_approval_hardening.sql unmodified.
-- Status: Validated against a disposable local PostgreSQL 18 container only.
--         NOT executed against staging or production databases.
--
-- Transaction guidance:
-- Flyway wraps each PostgreSQL migration script in a single transaction by
-- default. Explicit BEGIN/COMMIT statements are intentionally omitted (matching
-- 0002_fix_approval_hardening.sql). All statements below are transactional in
-- PostgreSQL. When applying manually via psql, run:
--   psql --single-transaction -v ON_ERROR_STOP=1 \
--     -f sql/migrations/0003_ai_explanation_discriminators.sql
--
-- Scope:
-- 1. Add mode ('simple' | 'developer') and artifact_type ('explanation' |
--    'recommendations') discriminators to ai_explanations with safe defaults,
--    CHECK constraints, and a composite index for mode-aware latest lookups.
-- 2. Align fix_proposals.status column default from 'DRAFT' to
--    'PENDING_APPROVAL' while preserving 'DRAFT' in the existing CHECK
--    constraint and preserving all Stage 4 triggers and version ownership.
-- =============================================================================

-- 1. AI explanation & recommendation discriminators
--    Matches actual codebase values:
--      - InterfaceMode: 'simple' | 'developer' (default 'simple')
--      - Shared ai_explanations repositories:
--          AIExplanationRepository     -> 'explanation' (default for legacy rows)
--          AIRecommendationsRepository -> 'recommendations'
--    PostgreSQL applies NOT NULL DEFAULT values safely to any existing rows
--    without requiring a separate UPDATE statement.
ALTER TABLE ai_explanations
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'simple',
  ADD COLUMN IF NOT EXISTS artifact_type TEXT NOT NULL DEFAULT 'explanation';

ALTER TABLE ai_explanations
  DROP CONSTRAINT IF EXISTS ai_explanations_mode_check;
ALTER TABLE ai_explanations
  ADD CONSTRAINT ai_explanations_mode_check
  CHECK (mode IN ('simple', 'developer'));

ALTER TABLE ai_explanations
  DROP CONSTRAINT IF EXISTS ai_explanations_artifact_type_check;
ALTER TABLE ai_explanations
  ADD CONSTRAINT ai_explanations_artifact_type_check
  CHECK (artifact_type IN ('explanation', 'recommendations'));

-- Supports latest-record lookups for both:
--   - finding_id + artifact_type + mode ORDER BY created_at DESC
--   - finding_id + artifact_type ORDER BY created_at DESC (optional mode on GET /explain)
-- Existing idx_ai_explanations_finding_id is preserved unmodified.
CREATE INDEX IF NOT EXISTS idx_ai_explanations_finding_artifact_mode_created
  ON ai_explanations(finding_id, artifact_type, mode, created_at DESC);

-- 2. Align fix_proposals.status default with MVP generation behavior
--    0001_initial_schema.sql CHECK already permits 'PENDING_APPROVAL' and keeps
--    'DRAFT' reserved for future explicit Save as Draft functionality.
--    FixProposalService.generateProposal explicitly inserts 'PENDING_APPROVAL'.
--    No rows are updated here; trg_fix_proposals_content_immutable remains the
--    sole owner of fix_proposals.version increments.
ALTER TABLE fix_proposals
  ALTER COLUMN status SET DEFAULT 'PENDING_APPROVAL';
