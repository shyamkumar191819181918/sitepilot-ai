export type InterfaceMode = 'simple' | 'developer';

export type AuditCategory = 'performance' | 'seo' | 'accessibility' | 'best-practices';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'informational';

export type ScanStatus = 'queued' | 'running' | 'completed' | 'failed';

export type DeviceProfile = 'mobile' | 'desktop';

export type FixProposalStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUBMITTED_FOR_REVIEW'
  | 'CLOSED'
  | 'FAILED';

export interface ProfileRecord {
  id: string; // Firebase Auth UID (TEXT primary key)
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface SiteRecord {
  id: string;
  userId: string;
  name: string;
  canonicalUrl: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ScanRecord {
  id: string;
  siteId: string;
  userId: string;
  submittedUrl: string;
  status: ScanStatus;
  deviceProfile: DeviceProfile;
  scannerVersion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  failureCode: string | null;
  failureMessageSafe: string | null;
  createdAt: string;
}

export interface ScanResultRecord {
  id: string;
  scanId: string;
  category: AuditCategory;
  score: number | null; // 0-100 only when provided by engine, never fabricated
  scoreSource: string;
  scoreMode: 'lab' | 'field' | 'mixed';
  metrics: Record<string, string | number | null>;
  createdAt: string;
}

export interface FindingRecord {
  id: string;
  scanId: string;
  category: AuditCategory;
  sourceEngine: string;
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  priority: number; // transparent rule-based ordering score
  priorityReason: string;
  evidence: Record<string, unknown>;
  affectedUrl: string | null;
  affectedElement: string | null;
  metricValue: number | null;
  metricUnit: string | null;
  documentationUrl: string | null;
  recommendedAction: string | null;
  createdAt: string;
}

export type AIExplanationStatus = 'completed' | 'fallback' | 'failed';

export interface AIExplanationRecord {
  id: string;
  findingId: string;
  provider: string;
  model: string | null;
  mode?: InterfaceMode;
  output: {
    summary: string;
    plain_language_explanation: string;
    technical_explanation: string;
    impact: string;
    recommended_steps: string[];
    code_example: string | null;
    assumptions: string[];
    limitations: string[];
    confidence: 'high' | 'medium' | 'low';
  };
  status: AIExplanationStatus;
  createdAt: string;
}

export type RecommendationDifficulty = 'easy' | 'moderate' | 'hard';

export interface StructuredRecommendationItem {
  title: string;
  rationale: string;
  action_steps: string[];
  difficulty: RecommendationDifficulty;
  expected_benefit: string;
  documentation_links: string[];
  finding_id: string;
  rule_id: string;
  category: AuditCategory;
  severity: Severity;
  priority: number;
}

export interface AIRecommendationsRecord {
  id: string;
  findingId: string;
  provider: string;
  model: string | null;
  mode: InterfaceMode;
  output: {
    summary: string;
    recommendations: StructuredRecommendationItem[];
    assumptions: string[];
    limitations: string[];
  };
  status: AIExplanationStatus;
  createdAt: string;
}

export type FixProposalType = 'recommendation' | 'code_snippet' | 'repository_patch';
export type MvpFixProposalType = 'recommendation' | 'code_snippet';
export type FixReviewDecision = 'APPROVED' | 'REJECTED' | 'REVOKED' | 'REOPENED';

export type FixSourceAvailability =
  | 'scanner_reported_element'
  | 'verified_repository_source'
  | 'unavailable';

export interface FixProposalValidationMeta {
  title: string;
  summary: string;
  rationale: string;
  actionSteps: string[];
  originalSnippet: string | null;
  targetSelector: string | null;
  sourceAvailability: FixSourceAvailability;
  isIllustrative: boolean;
  language: string | null;
  provider: string;
  model: string | null;
  mode: InterfaceMode;
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  warnings: string[];
  documentationLinks: string[];
  appliedToExternalSite: false;
}

export interface FixProposalRecord {
  id: string;
  findingId: string;
  userId: string;
  status: FixProposalStatus;
  version: number;
  proposalType: FixProposalType;
  patchContent: string | null;
  patchHash: string;
  assumptions: string[];
  limitations: string[];
  validation: FixProposalValidationMeta;
  createdAt: string;
  updatedAt: string;
}

export interface FixReviewRecord {
  id: string;
  fixProposalId: string;
  userId: string;
  decision: FixReviewDecision;
  patchHashReviewed: string;
  comment: string | null;
  createdAt: string;
}

export interface FixProposalBundle {
  proposal: FixProposalRecord;
  finding: Pick<
    FindingRecord,
    | 'id'
    | 'scanId'
    | 'category'
    | 'sourceEngine'
    | 'ruleId'
    | 'title'
    | 'description'
    | 'severity'
    | 'priority'
    | 'priorityReason'
    | 'affectedUrl'
    | 'affectedElement'
    | 'metricValue'
    | 'metricUnit'
    | 'documentationUrl'
    | 'recommendedAction'
  >;
  reviews: FixReviewRecord[];
}

export interface ServiceHealthItem {
  id: string;
  label: string;
  configured: boolean;
  stage: string;
  detail: string;
}

export interface SafeErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}
