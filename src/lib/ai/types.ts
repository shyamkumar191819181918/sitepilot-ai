import type { AIExplanationOutput } from '@/lib/validation/schemas';
import type { FindingRecord, InterfaceMode } from '@/types/domain';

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
  >;
  mode: InterfaceMode;
}

export interface AIExplanationResponse {
  provider: string;
  model: string | null;
  usedRuleFallback: boolean;
  output: AIExplanationOutput;
}

export interface AIProviderAdapter {
  readonly providerId: string;
  explainFinding(request: AIExplanationRequest): Promise<AIExplanationResponse>;
}
