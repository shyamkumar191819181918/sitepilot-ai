-- =============================================================================
-- SitePilot AI — Stage 4 Additive Hardening Migration (PLANNING DDL ONLY)
-- =============================================================================
-- Preserves sql/migrations/0001_initial_schema.sql unmodified.
-- Status: NOT executed against any live database. Apply only after PostgreSQL
-- / Firebase SQL Connect provisioning and explicit approval.
--
-- Transaction guidance:
-- This repository does not yet include a migration runner, and runners such
-- as Flyway/Prisma/SQL Connect may wrap scripts automatically. Therefore this
-- file intentionally omits BEGIN/COMMIT. When applying manually via psql, run:
--   psql --single-transaction -v ON_ERROR_STOP=1 -f sql/migrations/0002_fix_approval_hardening.sql
--
-- Audit retention & deletion policy:
-- fix_reviews is strictly append-only audit evidence. Every FK chain capable
-- of cascading deletes into fix_reviews is switched from ON DELETE CASCADE to
-- ON DELETE RESTRICT (sites, scans, findings, fix_proposals, fix_reviews, and
-- profiles). Normal account/site deactivation should use soft-delete columns
-- (profiles.archived_at, sites.archived_at) rather than hard DELETE.
--
-- Privilege assumption:
-- Application DB roles MUST NOT hold TRUNCATE, TRIGGER, SUPERUSER, or table
-- ownership privileges on fix_reviews. A BEFORE TRUNCATE statement trigger is
-- added as defense-in-depth against accidental/unauthorized truncation.
-- =============================================================================

-- 1. Soft-delete archival support so sites/profiles can be deactivated without
--    destroying append-only fix review history.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE sites
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- 2. Replace ON DELETE CASCADE along every path reaching fix_reviews with
--    ON DELETE RESTRICT so deletes cannot silently purge or break audit history.
ALTER TABLE sites
  DROP CONSTRAINT IF EXISTS sites_user_id_fkey;
ALTER TABLE sites
  ADD CONSTRAINT sites_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE RESTRICT;

ALTER TABLE scans
  DROP CONSTRAINT IF EXISTS scans_site_id_fkey,
  DROP CONSTRAINT IF EXISTS scans_user_id_fkey;
ALTER TABLE scans
  ADD CONSTRAINT scans_site_id_fkey
  FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE RESTRICT,
  ADD CONSTRAINT scans_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE RESTRICT;

ALTER TABLE findings
  DROP CONSTRAINT IF EXISTS findings_scan_id_fkey;
ALTER TABLE findings
  ADD CONSTRAINT findings_scan_id_fkey
  FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE RESTRICT;

ALTER TABLE fix_proposals
  DROP CONSTRAINT IF EXISTS fix_proposals_finding_id_fkey,
  DROP CONSTRAINT IF EXISTS fix_proposals_user_id_fkey;
ALTER TABLE fix_proposals
  ADD CONSTRAINT fix_proposals_finding_id_fkey
  FOREIGN KEY (finding_id) REFERENCES findings(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fix_proposals_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE RESTRICT;

ALTER TABLE fix_reviews
  DROP CONSTRAINT IF EXISTS fix_reviews_fix_proposal_id_fkey,
  DROP CONSTRAINT IF EXISTS fix_reviews_user_id_fkey;
ALTER TABLE fix_reviews
  ADD CONSTRAINT fix_reviews_fix_proposal_id_fkey
  FOREIGN KEY (fix_proposal_id) REFERENCES fix_proposals(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fix_reviews_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE RESTRICT;

-- 3. Expand fix_reviews.decision to support immutable REVOKED and REOPENED entries
--    and validate non-null SHA-256 patch_hash_reviewed format.
ALTER TABLE fix_reviews
  DROP CONSTRAINT IF EXISTS fix_reviews_decision_check;

ALTER TABLE fix_reviews
  ADD CONSTRAINT fix_reviews_decision_check
  CHECK (decision IN ('APPROVED', 'REJECTED', 'REVOKED', 'REOPENED'));

ALTER TABLE fix_reviews
  DROP CONSTRAINT IF EXISTS fix_reviews_patch_hash_reviewed_format_check;

ALTER TABLE fix_reviews
  ADD CONSTRAINT fix_reviews_patch_hash_reviewed_format_check
  CHECK (
    patch_hash_reviewed IS NOT NULL
    AND patch_hash_reviewed ~ '^sha256:[a-f0-9]{64}$'
  ) NOT VALID;

-- 4. Optimistic concurrency version column & canonical SHA-256 patch hash guard
--    on fix_proposals (run VALIDATE CONSTRAINT after verifying any legacy rows).
ALTER TABLE fix_proposals
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

ALTER TABLE fix_proposals
  DROP CONSTRAINT IF EXISTS fix_proposals_patch_hash_format_check;

ALTER TABLE fix_proposals
  ADD CONSTRAINT fix_proposals_patch_hash_format_check
  CHECK (patch_hash IS NOT NULL AND patch_hash ~ '^sha256:[a-f0-9]{64}$') NOT VALID;

-- 5. Enforce append-only immutability on fix_reviews (block UPDATE, DELETE, TRUNCATE)
CREATE OR REPLACE FUNCTION prevent_fix_review_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'fix_reviews is append-only; % operations are prohibited.', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fix_reviews_immutable ON fix_reviews;
CREATE TRIGGER trg_fix_reviews_immutable
  BEFORE UPDATE OR DELETE ON fix_reviews
  FOR EACH ROW EXECUTE FUNCTION prevent_fix_review_mutation();

CREATE OR REPLACE FUNCTION prevent_fix_review_truncate()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'fix_reviews is append-only; TRUNCATE operations are prohibited.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fix_reviews_no_truncate ON fix_reviews;
CREATE TRIGGER trg_fix_reviews_no_truncate
  BEFORE TRUNCATE ON fix_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_fix_review_truncate();

-- Replace broad FOR ALL policy on fix_reviews with explicit SELECT and INSERT policies
DROP POLICY IF EXISTS fix_reviews_owner ON fix_reviews;

CREATE POLICY fix_reviews_owner_select ON fix_reviews
  FOR SELECT
  USING (user_id = current_setting('app.current_user_id', true));

CREATE POLICY fix_reviews_owner_insert ON fix_reviews
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- 6. Cross-tenant ownership consistency & review-hash binding guards
CREATE OR REPLACE FUNCTION enforce_fix_proposal_finding_owner()
RETURNS TRIGGER AS $$
DECLARE
  finding_owner TEXT;
BEGIN
  SELECT s.user_id INTO finding_owner
  FROM findings f
  JOIN scans s ON s.id = f.scan_id
  WHERE f.id = NEW.finding_id;

  IF finding_owner IS NULL OR finding_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'fix_proposals.user_id must match owner of finding_id.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fix_proposals_owner_match ON fix_proposals;
CREATE TRIGGER trg_fix_proposals_owner_match
  BEFORE INSERT OR UPDATE ON fix_proposals
  FOR EACH ROW EXECUTE FUNCTION enforce_fix_proposal_finding_owner();

CREATE OR REPLACE FUNCTION enforce_fix_review_proposal_owner()
RETURNS TRIGGER AS $$
DECLARE
  proposal_owner TEXT;
  proposal_hash TEXT;
BEGIN
  SELECT fp.user_id, fp.patch_hash INTO proposal_owner, proposal_hash
  FROM fix_proposals fp
  WHERE fp.id = NEW.fix_proposal_id;

  IF proposal_owner IS NULL OR proposal_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'fix_reviews.user_id must match owner of fix_proposal_id.';
  END IF;

  IF proposal_hash IS NULL OR NEW.patch_hash_reviewed IS DISTINCT FROM proposal_hash THEN
    RAISE EXCEPTION 'fix_reviews.patch_hash_reviewed must match fix_proposals.patch_hash.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fix_reviews_owner_match ON fix_reviews;
CREATE TRIGGER trg_fix_reviews_owner_match
  BEFORE INSERT ON fix_reviews
  FOR EACH ROW EXECUTE FUNCTION enforce_fix_review_proposal_owner();

-- 7. Enforce complete review-critical proposal content immutability after creation.
--    Only status, updated_at, and trigger-managed version may change on UPDATE.
CREATE OR REPLACE FUNCTION prevent_fix_proposal_content_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.patch_hash IS DISTINCT FROM OLD.patch_hash
     OR NEW.patch_content IS DISTINCT FROM OLD.patch_content
     OR NEW.proposal_type IS DISTINCT FROM OLD.proposal_type
     OR NEW.assumptions_json IS DISTINCT FROM OLD.assumptions_json
     OR NEW.validation_json IS DISTINCT FROM OLD.validation_json
     OR NEW.finding_id IS DISTINCT FROM OLD.finding_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Proposal content, metadata, hash, finding_id, and user_id are immutable; create a new proposal instead.';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fix_proposals_content_immutable ON fix_proposals;
CREATE TRIGGER trg_fix_proposals_content_immutable
  BEFORE UPDATE ON fix_proposals
  FOR EACH ROW EXECUTE FUNCTION prevent_fix_proposal_content_mutation();

-- Note: After verifying any pre-existing legacy rows in live PostgreSQL, run:
--   ALTER TABLE fix_proposals VALIDATE CONSTRAINT fix_proposals_patch_hash_format_check;
--   ALTER TABLE fix_reviews VALIDATE CONSTRAINT fix_reviews_patch_hash_reviewed_format_check;
