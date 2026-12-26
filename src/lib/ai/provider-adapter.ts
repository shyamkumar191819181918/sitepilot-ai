import 'server-only';

import {
  ALLOWED_DOC_HOSTNAMES,
  aiExplanationOutputSchema,
  aiFixProposalOutputSchema,
  aiRecommendationsOutputSchema,
} from '@/lib/validation/schemas';
import type {
  AuditCategory,
  FindingRecord,
  RecommendationDifficulty,
  Severity,
} from '@/types/domain';
import {
  GeminiExplanationAdapter,
  type GeminiInteractionsClient,
} from './gemini-adapter';
import {
  AIProviderError,
  type AIExplanationRequest,
  type AIExplanationResponse,
  type AIFixProposalResponse,
  type AIProviderAdapter,
  type AIRecommendationsResponse,
} from './types';

const CATEGORY_PLAIN_IMPACT: Record<AuditCategory, string> = {
  performance:
    'Slow loading or layout instability can frustrate visitors, increase bounce rates, and degrade real-world experience on mobile networks.',
  seo: 'Missing or weak technical SEO metadata can reduce how clearly search engines understand and display the page in results (without guaranteeing indexing or rankings).',
  accessibility:
    'Accessibility barriers can prevent people using screen readers, keyboards, or assistive technologies from perceiving or operating the page effectively.',
  'best-practices':
    'Modern web best-practice issues can introduce browser warnings, reliability glitches, or harder-to-maintain code.',
};

const CATEGORY_NEXT_STEP_HINTS: Record<AuditCategory, string> = {
  performance:
    'Inspect the affected resource or diagnostic timing in browser DevTools and avoid claiming field improvements until verified by a fresh scan.',
  seo: 'Check the rendered HTML <head> and page metadata in your template or CMS; note that passing technical checks does not guarantee search engine indexing.',
  accessibility:
    'Test the affected control with keyboard-only navigation and a screen reader, keeping in mind automated checks only catch a subset of barriers.',
  'best-practices':
    'Review browser console diagnostics and dependency warnings in a staging environment before deploying.',
};

const CATEGORY_DIFFICULTY: Record<AuditCategory, RecommendationDifficulty> = {
  seo: 'easy',
  accessibility: 'moderate',
  'best-practices': 'moderate',
  performance: 'moderate',
};

const CATEGORY_EXPECTED_BENEFIT: Record<AuditCategory, string> = {
  performance:
    'Helps improve perceived page responsiveness and visual stability when verified with a subsequent scan. No numeric gain is guaranteed.',
  seo: 'Improves technical clarity for search engines and link previews. Passing checks does not guarantee indexing or ranking changes.',
  accessibility:
    'Reduces barriers for visitors using assistive technologies and keyboard navigation. Manual review is still required beyond automated checks.',
  'best-practices':
    'Reduces browser warnings and supports more reliable, maintainable page behavior after verification.',
};

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  informational: 1,
};

function safeFindingDocLinks(docUrl: string | null | undefined): string[] {
  if (!docUrl) return [];
  try {
    const parsed = new URL(docUrl);
    if (
      parsed.protocol === 'https:' &&
      ALLOWED_DOC_HOSTNAMES.has(parsed.hostname.toLowerCase())
    ) {
      return [parsed.toString()];
    }
  } catch {
    return [];
  }
  return [];
}

export interface PrioritizedRecommendationItem {
  findingId: string;
  ruleId: string;
  category: AuditCategory;
  severity: Severity;
  priority: number;
  priorityReason: string;
  rank: number;
  actionSummary: string;
}

/**
 * Transparently orders findings using the deterministic scanner priority and
 * severity rules (SITEPILOT_MASTER_SPEC.md §6.5). Never overrides scanner scores.
 */
export function buildPrioritizedRecommendations(
  findings: FindingRecord[]
): PrioritizedRecommendationItem[] {
  const sorted = [...findings].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
  });

  return sorted.map((finding, index) => ({
    findingId: finding.id,
    ruleId: finding.ruleId,
    category: finding.category,
    severity: finding.severity,
    priority: finding.priority,
    priorityReason: finding.priorityReason,
    rank: index + 1,
    actionSummary:
      finding.recommendedAction?.trim() ||
      `Inspect ${finding.sourceEngine} rule "${finding.ruleId}" and verify fixes with a follow-up scan.`,
  }));
}

/**
 * Deterministic rule-based fallback adapter (SITEPILOT_MASTER_SPEC.md §7.5 & §15.3).
 * Ensures users still receive honest, evidence-grounded guidance when no external
 * AI key is configured, the provider fails, or daily AI allowance is exhausted —
 * without fabricating metrics, technologies, files, selectors, or code patches.
 */
export class RuleBasedExplanationAdapter implements AIProviderAdapter {
  readonly providerId = 'rule-fallback';

  async explainFinding(
    request: AIExplanationRequest,
    fallbackReason: string | null = 'AI_NOT_CONFIGURED'
  ): Promise<AIExplanationResponse> {
    const { finding } = request;
    const metricText =
      finding.metricValue !== null && finding.metricUnit
        ? `Measured value: ${finding.metricValue} ${finding.metricUnit}.`
        : 'No numeric metric value was reported by the scanner for this finding.';

    const priorityText =
      typeof finding.priority === 'number'
        ? ` Priority: ${finding.priority}${finding.priorityReason ? ` (${finding.priorityReason})` : ''}.`
        : '';

    const evidenceCount =
      typeof finding.evidence?.itemCount === 'number'
        ? ` Evidence items reported: ${finding.evidence.itemCount}.`
        : '';

    const displayValueText =
      typeof finding.evidence?.displayValue === 'string' && finding.evidence.displayValue.trim()
        ? ` Scanner display value: ${finding.evidence.displayValue.trim()}.`
        : '';

    const steps = [
      finding.recommendedAction?.trim() ||
        `Review the ${finding.sourceEngine} documentation for rule "${finding.ruleId}" and inspect the affected page element.`,
      CATEGORY_NEXT_STEP_HINTS[finding.category],
      'Apply any change in a staging or development branch and review it manually before publishing.',
      'Re-run a fresh SitePilot scan after deploying to confirm whether the measured result improved.',
    ];

    const limitations = [
      'Does not invent scores, DOM snippets, or root causes beyond the provided finding evidence.',
      'AI guidance does not automatically modify your website or verify fixes without a fresh re-scan.',
    ];
    if (finding.category === 'accessibility') {
      limitations.push(
        'Automated accessibility checks detect only a subset of barriers and do not establish legal compliance or certification.'
      );
    }
    if (finding.category === 'performance') {
      limitations.push(
        'Lab diagnostics (including TBT) do not replace real-user field metrics (such as INP).'
      );
    }

    const candidate = {
      summary: `${finding.title} (${finding.severity.toUpperCase()} — ${finding.category}).`,
      plain_language_explanation: finding.description,
      technical_explanation: `Source engine: ${finding.sourceEngine}. Rule ID: ${finding.ruleId}. ${metricText}${displayValueText}${priorityText}${evidenceCount}${
        finding.affectedElement ? ` Affected element: ${finding.affectedElement}.` : ''
      }${finding.affectedUrl ? ` Affected URL: ${finding.affectedUrl}.` : ''}`,
      impact: `Classified as ${finding.severity} severity in ${finding.category} based on scanner output. ${CATEGORY_PLAIN_IMPACT[finding.category]}`,
      recommended_steps: steps,
      code_example: null,
      assumptions: [
        'This explanation is generated deterministically from stored scanner metadata (no external LLM call).',
      ],
      limitations,
      confidence: 'medium' as const,
    };

    const validated = aiExplanationOutputSchema.parse(candidate);

    return {
      provider: this.providerId,
      model: null,
      usedRuleFallback: true,
      fallbackReason,
      warnings: [],
      output: validated,
    };
  }

  async generateRecommendations(
    request: AIExplanationRequest,
    fallbackReason: string | null = 'AI_NOT_CONFIGURED'
  ): Promise<AIRecommendationsResponse> {
    const { finding } = request;
    const priority =
      typeof finding.priority === 'number' && Number.isFinite(finding.priority)
        ? Math.max(0, Math.min(100, Math.round(finding.priority)))
        : 0;
    const findingId = finding.id ?? finding.ruleId;
    const docLinks = safeFindingDocLinks(finding.documentationUrl);
    const difficulty =
      finding.severity === 'critical' && finding.category === 'performance'
        ? 'hard'
        : CATEGORY_DIFFICULTY[finding.category];

    const rationaleBase = finding.priorityReason?.trim()
      ? `Scanner classified this ${finding.severity} ${finding.category} finding (priority ${priority}). Basis: ${finding.priorityReason.trim()}`
      : `Scanner classified this ${finding.severity} ${finding.category} finding (priority ${priority}) under rule "${finding.ruleId}".`;

    const elementNote = finding.affectedElement
      ? ` Reported element: ${finding.affectedElement}.`
      : ' No specific DOM selector or source file path was reported by the scanner.';

    const limitations = [
      'Generated deterministically from stored scanner evidence without an external LLM call.',
      'Recommendations do not automatically modify your website; review changes manually and re-scan to verify.',
    ];
    if (finding.category === 'accessibility') {
      limitations.push(
        'Automated accessibility checks detect only a subset of barriers and do not establish legal compliance.'
      );
    }
    if (finding.category === 'performance') {
      limitations.push(
        'Lab diagnostics (including TBT) do not replace real-user field metrics (such as INP).'
      );
    }

    const candidate = {
      summary: `Deterministic remediation recommendations for "${finding.title}" (${finding.severity.toUpperCase()}).`,
      recommendations: [
        {
          title: `Address "${finding.title}"`,
          rationale: `${rationaleBase}${elementNote}`,
          action_steps: [
            finding.recommendedAction?.trim() ||
              `Review the ${finding.sourceEngine} guidance for rule "${finding.ruleId}".`,
            CATEGORY_NEXT_STEP_HINTS[finding.category],
            'Test the update in a staging or development environment before deploying.',
          ],
          difficulty,
          expected_benefit: CATEGORY_EXPECTED_BENEFIT[finding.category],
          documentation_links: docLinks,
          finding_id: findingId,
          rule_id: finding.ruleId,
          category: finding.category,
          severity: finding.severity,
          priority,
        },
        {
          title: 'Re-scan and verify the outcome',
          rationale:
            'A recommendation is not verified until a fresh audit confirms the finding has improved or cleared.',
          action_steps: [
            'Deploy the reviewed change through your normal release process.',
            'Run a follow-up SitePilot scan for the same URL and device profile.',
            'Compare the new scanner status and evidence against this finding.',
          ],
          difficulty: 'easy' as const,
          expected_benefit:
            'Confirms objectively whether the change resolved the reported scanner issue without relying on assumptions.',
          documentation_links: docLinks,
          finding_id: findingId,
          rule_id: finding.ruleId,
          category: finding.category,
          severity: finding.severity,
          priority,
        },
      ],
      assumptions: [
        'SitePilot AI does not have access to your source repository, hosting config, or framework stack.',
      ],
      limitations,
    };

    const validated = aiRecommendationsOutputSchema.parse(candidate);

    return {
      provider: this.providerId,
      model: null,
      usedRuleFallback: true,
      fallbackReason,
      warnings: [],
      output: validated,
    };
  }

  async generateFixProposal(
    request: AIExplanationRequest,
    fallbackReason: string | null = 'AI_NOT_CONFIGURED'
  ): Promise<AIFixProposalResponse> {
    const { finding } = request;
    const originalSnippet = finding.affectedElement?.trim()
      ? finding.affectedElement.trim().slice(0, 4000)
      : null;

    const sampleItems = finding.evidence?.sampleItems;
    let targetSelector: string | null = null;
    if (Array.isArray(sampleItems) && sampleItems.length > 0) {
      const first = sampleItems[0];
      if (first && typeof first === 'object' && 'selector' in first) {
        const sel = (first as { selector?: unknown }).selector;
        if (typeof sel === 'string' && sel.trim().length > 0) {
          targetSelector = sel.trim().slice(0, 300);
        }
      }
    }

    const sourceAvailability =
      originalSnippet || targetSelector ? 'scanner_reported_element' : 'unavailable';

    const docLinks = safeFindingDocLinks(finding.documentationUrl);
    const limitations = [
      'Generated deterministically from stored scanner metadata without an external LLM call.',
      'Approving this proposal records your review decision only; it does not modify any external website. Re-scan after deploying to verify.',
    ];
    if (finding.category === 'accessibility') {
      limitations.push(
        'Automated accessibility checks detect only a subset of barriers and do not establish legal compliance.'
      );
    }

    const candidate = {
      title: `Review and resolve "${finding.title}"`,
      summary: `Deterministic remediation proposal for ${finding.category} finding (${finding.severity.toUpperCase()} — rule "${finding.ruleId}").`,
      rationale: finding.priorityReason?.trim()
        ? `Scanner basis: ${finding.priorityReason.trim()}`
        : `Reported by ${finding.sourceEngine} under rule "${finding.ruleId}".`,
      proposal_type: 'recommendation' as const,
      action_steps: [
        finding.recommendedAction?.trim() ||
          `Review official guidance for rule "${finding.ruleId}" and inspect the affected page element.`,
        CATEGORY_NEXT_STEP_HINTS[finding.category],
        'Implement and review the change manually in a staging or development branch.',
        'Re-run a fresh SitePilot scan after deploying to confirm the issue improved.',
      ],
      original_snippet: originalSnippet,
      target_selector: targetSelector,
      patch_content: null,
      language: null,
      assumptions: [
        'No repository source code is connected; no executable patch was fabricated.',
      ],
      limitations,
      documentation_links: docLinks,
    };

    const validated = aiFixProposalOutputSchema.parse(candidate);

    return {
      provider: this.providerId,
      model: null,
      usedRuleFallback: true,
      fallbackReason,
      warnings: [],
      sourceAvailability,
      isIllustrative: true,
      output: validated,
    };
  }
}

/**
 * Wraps a primary LLM adapter so transient outages, timeouts, auth issues,
 * unsupported model errors, quota errors, or schema/grounding failures degrade
 * transparently to the deterministic rule-based fallback instead of blocking access.
 */
export class FallbackAIProviderAdapter implements AIProviderAdapter {
  readonly providerId: string;

  constructor(
    private readonly primary: AIProviderAdapter,
    private readonly fallback: RuleBasedExplanationAdapter = new RuleBasedExplanationAdapter()
  ) {
    this.providerId = primary.providerId;
  }

  async explainFinding(request: AIExplanationRequest): Promise<AIExplanationResponse> {
    try {
      return await this.primary.explainFinding(request);
    } catch (err) {
      const reason = err instanceof AIProviderError ? err.code : 'AI_UPSTREAM_ERROR';
      const safeDetail =
        err instanceof AIProviderError
          ? err.safeMessage
          : 'Live AI explanation was temporarily unavailable.';
      const degraded = await this.fallback.explainFinding(request, reason);
      return {
        ...degraded,
        warnings: [`Fell back to deterministic rule-based guidance because ${safeDetail}`],
      };
    }
  }

  async generateRecommendations(
    request: AIExplanationRequest
  ): Promise<AIRecommendationsResponse> {
    if (!this.primary.generateRecommendations) {
      return this.fallback.generateRecommendations(request, 'AI_PROVIDER_UNSUPPORTED');
    }
    try {
      return await this.primary.generateRecommendations(request);
    } catch (err) {
      const reason = err instanceof AIProviderError ? err.code : 'AI_UPSTREAM_ERROR';
      const safeDetail =
        err instanceof AIProviderError
          ? err.safeMessage
          : 'Live AI recommendations were temporarily unavailable.';
      const degraded = await this.fallback.generateRecommendations(request, reason);
      return {
        ...degraded,
        warnings: [
          `Fell back to deterministic rule-based recommendations because ${safeDetail}`,
        ],
      };
    }
  }

  async generateFixProposal(request: AIExplanationRequest): Promise<AIFixProposalResponse> {
    if (!this.primary.generateFixProposal) {
      return this.fallback.generateFixProposal(request, 'AI_PROVIDER_UNSUPPORTED');
    }
    try {
      return await this.primary.generateFixProposal(request);
    } catch (err) {
      const reason = err instanceof AIProviderError ? err.code : 'AI_UPSTREAM_ERROR';
      const safeDetail =
        err instanceof AIProviderError
          ? err.safeMessage
          : 'Live AI fix proposal generation was temporarily unavailable.';
      const degraded = await this.fallback.generateFixProposal(request, reason);
      return {
        ...degraded,
        warnings: [
          `Fell back to deterministic proposal guidance because ${safeDetail}`,
        ],
      };
    }
  }
}

export interface CreateAIProviderAdapterConfig {
  provider: 'gemini' | 'openai' | 'none';
  apiKey?: string | null;
  apiKeyConfigured: boolean;
  model?: string | null;
  timeoutMs?: number;
  enableRuleFallback: boolean;
  geminiClientFactory?: (options: {
    apiKey: string;
    timeoutMs: number;
  }) => GeminiInteractionsClient;
}

export function createAIProviderAdapter(
  config: CreateAIProviderAdapterConfig
): AIProviderAdapter {
  const fallback = new RuleBasedExplanationAdapter();

  if (config.provider === 'none' || !config.apiKeyConfigured || !config.apiKey?.trim()) {
    if (config.enableRuleFallback) {
      return fallback;
    }
    throw new AIProviderError(
      'AI_NOT_CONFIGURED',
      'No AI provider is configured and rule-based fallback is disabled.',
      false
    );
  }

  if (config.provider === 'gemini') {
    const gemini = new GeminiExplanationAdapter({
      apiKey: config.apiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      clientFactory: config.geminiClientFactory,
    });
    return config.enableRuleFallback ? new FallbackAIProviderAdapter(gemini, fallback) : gemini;
  }

  // OpenAI adapter is not implemented in Stage 3; be explicit and honest.
  if (config.enableRuleFallback) {
    return {
      providerId: fallback.providerId,
      explainFinding: (request) =>
        fallback.explainFinding(request, 'AI_PROVIDER_UNSUPPORTED').then((res) => ({
          ...res,
          warnings: [
            `Provider "${config.provider}" is not yet implemented; using deterministic rule-based fallback.`,
          ],
        })),
      generateRecommendations: (request) =>
        fallback.generateRecommendations(request, 'AI_PROVIDER_UNSUPPORTED').then((res) => ({
          ...res,
          warnings: [
            `Provider "${config.provider}" is not yet implemented; using deterministic rule-based recommendations.`,
          ],
        })),
      generateFixProposal: (request) =>
        fallback.generateFixProposal(request, 'AI_PROVIDER_UNSUPPORTED').then((res) => ({
          ...res,
          warnings: [
            `Provider "${config.provider}" is not yet implemented; using deterministic proposal fallback.`,
          ],
        })),
    };
  }

  throw new AIProviderError(
    'AI_PROVIDER_UNSUPPORTED',
    `AI provider "${config.provider}" is not implemented. Configure AI_PROVIDER=gemini or enable rule-based fallback.`,
    false
  );
}
