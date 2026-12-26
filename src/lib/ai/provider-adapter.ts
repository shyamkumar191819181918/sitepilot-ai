import 'server-only';

import { aiExplanationOutputSchema } from '@/lib/validation/schemas';
import type { AIExplanationRequest, AIExplanationResponse, AIProviderAdapter } from './types';

/**
 * Deterministic rule-based fallback adapter (SITEPILOT_MASTER_SPEC.md §7.5 & §15.3).
 * Ensures users still receive honest, evidence-grounded guidance when no external
 * AI key is configured or daily AI allowance is exhausted — without fabricating metrics.
 */
export class RuleBasedExplanationAdapter implements AIProviderAdapter {
  readonly providerId = 'rule-fallback';

  async explainFinding(request: AIExplanationRequest): Promise<AIExplanationResponse> {
    const { finding } = request;
    const metricText =
      finding.metricValue !== null && finding.metricUnit
        ? `Measured value: ${finding.metricValue} ${finding.metricUnit}.`
        : 'No numeric metric value was reported by the scanner for this finding.';

    const candidate = {
      summary: `${finding.title} (${finding.severity.toUpperCase()} — ${finding.category}).`,
      plain_language_explanation: finding.description,
      technical_explanation: `Source engine: ${finding.sourceEngine}. Rule ID: ${finding.ruleId}. ${metricText}${
        finding.affectedElement ? ` Affected element: ${finding.affectedElement}.` : ''
      }`,
      impact: `Classified as ${finding.severity} severity in ${finding.category} based on scanner output.`,
      recommended_steps: [
        finding.recommendedAction?.trim() ||
          `Review the ${finding.sourceEngine} documentation for rule "${finding.ruleId}" and inspect the affected page element.`,
        'Apply the change in a staging or development branch and verify behaviour manually.',
        'Re-run a fresh scan after deploying to confirm whether the measured result improved.',
      ],
      code_example: null,
      assumptions: [
        'This explanation is generated deterministically from stored scanner metadata (no external LLM call).',
      ],
      limitations: [
        'Does not invent scores, DOM snippets, or root causes beyond the provided finding evidence.',
        'Automated findings do not replace manual accessibility, UX, or security review.',
      ],
      confidence: 'medium' as const,
    };

    const validated = aiExplanationOutputSchema.parse(candidate);

    return {
      provider: this.providerId,
      model: null,
      usedRuleFallback: true,
      output: validated,
    };
  }
}

export function createAIProviderAdapter(config: {
  provider: 'gemini' | 'openai' | 'none';
  apiKeyConfigured: boolean;
  enableRuleFallback: boolean;
}): AIProviderAdapter {
  // Stage 3 adds live Gemini / OpenAI server-side adapters with strict prompt-injection
  // boundaries, schema validation, timeouts, and per-user daily caps.
  if (config.provider === 'none' || !config.apiKeyConfigured) {
    if (config.enableRuleFallback) {
      return new RuleBasedExplanationAdapter();
    }
    throw new Error('No AI provider is configured and rule-based fallback is disabled.');
  }

  // Fallback safely until Stage 3 activates live LLM inference.
  if (config.enableRuleFallback) {
    return new RuleBasedExplanationAdapter();
  }
  throw new Error(`Live AI adapter "${config.provider}" activates in Stage 3.`);
}
