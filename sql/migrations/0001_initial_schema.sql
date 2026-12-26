-- =============================================================================
-- SitePilot AI — Initial Relational PostgreSQL Schema (Stage 1 Plan)
-- Source of Truth: docs/SITEPILOT_MASTER_SPEC.md section 11
-- Target: PostgreSQL via Firebase SQL Connect
-- Status: Planning migration only (NOT executed against any live database)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Helper trigger function for updated_at timestamps
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. User profiles (id maps directly to Firebase Auth UID)
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Website projects
CREATE TABLE IF NOT EXISTS sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  canonical_url TEXT NOT NULL CHECK (canonical_url ~* '^https?://'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sites_user_id ON sites(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sites_user_canonical_url ON sites(user_id, canonical_url);

CREATE TRIGGER trg_sites_updated_at
  BEFORE UPDATE ON sites
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Scans
CREATE TABLE IF NOT EXISTS scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  submitted_url TEXT NOT NULL CHECK (submitted_url ~* '^https?://'),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  device_profile TEXT NOT NULL DEFAULT 'mobile'
    CHECK (device_profile IN ('mobile', 'desktop')),
  scanner_version TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  failure_code TEXT,
  failure_message_safe TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scans_site_id ON scans(site_id);
CREATE INDEX IF NOT EXISTS idx_scans_user_created ON scans(user_id, created_at DESC);

-- 4. Scan category results (score nullable when engine omits it)
CREATE TABLE IF NOT EXISTS scan_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id UUID NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  category TEXT NOT NULL
    CHECK (category IN ('performance', 'seo', 'accessibility', 'best-practices')),
  score NUMERIC(5,2) CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  score_source TEXT NOT NULL,
  score_mode TEXT NOT NULL CHECK (score_mode IN ('lab', 'field', 'mixed')),
  metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scan_id, category, score_source, score_mode)
);

CREATE INDEX IF NOT EXISTS idx_scan_results_scan_id ON scan_results(scan_id);

-- 5. Normalised findings
CREATE TABLE IF NOT EXISTS findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id UUID NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  category TEXT NOT NULL
    CHECK (category IN ('performance', 'seo', 'accessibility', 'best-practices')),
  source_engine TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL
    CHECK (severity IN ('critical', 'high', 'medium', 'low', 'informational')),
  priority INTEGER NOT NULL DEFAULT 0,
  priority_reason TEXT NOT NULL DEFAULT '',
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  affected_url TEXT,
  affected_element TEXT,
  metric_value NUMERIC,
  metric_unit TEXT,
  documentation_url TEXT,
  recommended_action TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_findings_scan_priority ON findings(scan_id, priority DESC);
CREATE INDEX IF NOT EXISTS idx_findings_category_severity ON findings(category, severity);

-- 6. AI explanations grounded in stored findings
CREATE TABLE IF NOT EXISTS ai_explanations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_id UUID NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT,
  output_json JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'fallback', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_explanations_finding_id ON ai_explanations(finding_id);

-- 7. Fix proposals (human approval state machine)
CREATE TABLE IF NOT EXISTS fix_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_id UUID NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN (
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'REJECTED',
      'SUBMITTED_FOR_REVIEW',
      'CLOSED',
      'FAILED'
    )),
  proposal_type TEXT NOT NULL
    CHECK (proposal_type IN ('recommendation', 'code_snippet', 'repository_patch')),
  patch_content TEXT,
  patch_hash TEXT,
  assumptions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fix_proposals_user_status ON fix_proposals(user_id, status);
CREATE INDEX IF NOT EXISTS idx_fix_proposals_finding_id ON fix_proposals(finding_id);

CREATE TRIGGER trg_fix_proposals_updated_at
  BEFORE UPDATE ON fix_proposals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 8. Fix reviews (auditable approval/rejection records tied to exact patch hash)
CREATE TABLE IF NOT EXISTS fix_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fix_proposal_id UUID NOT NULL REFERENCES fix_proposals(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  patch_hash_reviewed TEXT,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fix_reviews_proposal_id ON fix_reviews(fix_proposal_id);

-- 9. GitHub connections (V1.1 — table planned only; unused in MVP)
CREATE TABLE IF NOT EXISTS github_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'github',
  provider_account_id TEXT NOT NULL,
  encrypted_token_reference TEXT NOT NULL,
  scopes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_github_connections_user_id ON github_connections(user_id);

-- 10. Activity logs (security-relevant audit trail)
CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata_safe_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_user_created ON activity_logs(user_id, created_at DESC);

-- 11. Daily fair-use usage limits
CREATE TABLE IF NOT EXISTS usage_limits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  scan_count INTEGER NOT NULL DEFAULT 0 CHECK (scan_count >= 0),
  ai_request_count INTEGER NOT NULL DEFAULT 0 CHECK (ai_request_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_usage_limits_user_period ON usage_limits(user_id, period_start);

CREATE TRIGGER trg_usage_limits_updated_at
  BEFORE UPDATE ON usage_limits
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- Portable PostgreSQL Row Level Security (RLS)
-- Server sets `SET LOCAL app.current_user_id = '<verified-firebase-uid>';`
-- inside each authenticated transaction. Zero client-supplied identity trusted.
-- =============================================================================

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE scan_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_explanations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fix_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE fix_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_limits ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_owner ON profiles
  USING (id = current_setting('app.current_user_id', true))
  WITH CHECK (id = current_setting('app.current_user_id', true));

CREATE POLICY sites_owner ON sites
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY scans_owner ON scans
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY scan_results_owner ON scan_results
  USING (EXISTS (
    SELECT 1 FROM scans s
    WHERE s.id = scan_results.scan_id
      AND s.user_id = current_setting('app.current_user_id', true)
  ));

CREATE POLICY findings_owner ON findings
  USING (EXISTS (
    SELECT 1 FROM scans s
    WHERE s.id = findings.scan_id
      AND s.user_id = current_setting('app.current_user_id', true)
  ));

CREATE POLICY ai_explanations_owner ON ai_explanations
  USING (EXISTS (
    SELECT 1 FROM findings f
    JOIN scans s ON s.id = f.scan_id
    WHERE f.id = ai_explanations.finding_id
      AND s.user_id = current_setting('app.current_user_id', true)
  ));

CREATE POLICY fix_proposals_owner ON fix_proposals
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY fix_reviews_owner ON fix_reviews
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY github_connections_owner ON github_connections
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY activity_logs_owner ON activity_logs
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

CREATE POLICY usage_limits_owner ON usage_limits
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
