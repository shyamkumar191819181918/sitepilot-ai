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
  id: string; // Firebase Auth UID
  email: string | null;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SiteRecord {
  id: string;
  userId: string;
  name: string;
  canonicalUrl: string;
  createdAt: string;
  updatedAt: string;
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

export interface FixProposalRecord {
  id: string;
  findingId: string;
  userId: string;
  status: FixProposalStatus;
  proposalType: 'recommendation' | 'code_snippet' | 'repository_patch';
  patchContent: string | null;
  patchHash: string | null;
  assumptions: string[];
  limitations: string[];
  createdAt: string;
  updatedAt: string;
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
