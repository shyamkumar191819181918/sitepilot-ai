import type {
  AIExplanationOutput,
  AIFixProposalOutput,
  AIRecommendationsOutput,
} from '@/lib/validation/schemas';
import type { FindingRecord, FixSourceAvailability, InterfaceMode } from '@/types/domain';

export interface AIExplanationRequest {
  finding: Pick<
    FindingRecord,
    | 'category'
    | 'sourceEngine'
    | 'ruleId'
    | 'title'
    | 'description'
    | 'severity'
    | 'evidence'
    | 'affectedUrl'
    | 'affectedElement'
    | 'metricValue'
    | 'metricUnit'
    | 'recommendedAction'
  > &
    Partial<Pick<FindingRecord, 'id' | 'priority' | 'priorityReason' | 'documentationUrl'>>;
  mode: InterfaceMode;
}

export interface AIExplanationResponse {
  provider: string;
  model: string | null;
  usedRuleFallback: boolean;
  fallbackReason?: string | null;
  modelSubstitutedFrom?: string | null;
  warnings?: string[];
  output: AIExplanationOutput;
}

export interface AIRecommendationsResponse {
  provider: string;
  model: string | null;
  usedRuleFallback: boolean;
  fallbackReason?: string | null;
  modelSubstitutedFrom?: string | null;
  warnings?: string[];
  output: AIRecommendationsOutput;
}

export interface AIFixProposalResponse {
  provider: string;
  model: string | null;
  usedRuleFallback: boolean;
  fallbackReason?: string | null;
  modelSubstitutedFrom?: string | null;
  warnings?: string[];
  sourceAvailability: FixSourceAvailability;
  isIllustrative: boolean;
  output: AIFixProposalOutput;
}

export interface AIProviderAdapter {
  readonly providerId: string;
  explainFinding(request: AIExplanationRequest): Promise<AIExplanationResponse>;
  generateRecommendations?(request: AIExplanationRequest): Promise<AIRecommendationsResponse>;
  generateFixProposal?(request: AIExplanationRequest): Promise<AIFixProposalResponse>;
}

export type AIProviderErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_PROVIDER_UNSUPPORTED'
  | 'AI_MODEL_UNAVAILABLE'
  | 'AI_AUTH_ERROR'
  | 'AI_QUOTA_EXCEEDED'
  | 'AI_TIMEOUT'
  | 'AI_INVALID_OUTPUT'
  | 'AI_UPSTREAM_ERROR';

export class AIProviderError extends Error {
  constructor(
    public readonly code: AIProviderErrorCode,
    public readonly safeMessage: string,
    public readonly retryable: boolean = false
  ) {
    super(safeMessage);
    this.name = 'AIProviderError';
  }
}
