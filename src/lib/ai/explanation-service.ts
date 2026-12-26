import 'server-only';

import type { AIExplanationRepository } from '@/lib/db/ai-repository';
import type { AIExplanationRecord, FindingRecord, InterfaceMode } from '@/types/domain';
import { RuleBasedExplanationAdapter } from './provider-adapter';
import { AIProviderError, type AIProviderAdapter } from './types';

export class AIQuotaExceededError extends Error {
  constructor(
    public readonly used: number,
    public readonly limit: number
  ) {
    super(
      `Daily AI explanation limit reached (${used}/${limit} used today). Try again tomorrow.`
    );
    this.name = 'AIQuotaExceededError';
  }
}

export interface AIUsageSummary {
  usedToday: number;
  limitPerDay: number;
  remainingToday: number;
}

export interface ExplainFindingServiceResult {
  explanation: AIExplanationRecord;
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  cached: boolean;
  warnings: string[];
  usage: AIUsageSummary;
}

export interface AIExplanationServiceOptions {
  adapter: AIProviderAdapter;
  repository: AIExplanationRepository;
  maxAiRequestsPerUserPerDay: number;
  enableRuleFallback: boolean;
  now?: () => Date;
}

function getUtcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function buildUsage(usedToday: number, limitPerDay: number): AIUsageSummary {
  return {
    usedToday,
    limitPerDay,
    remainingToday: Math.max(0, limitPerDay - usedToday),
  };
}

/**
 * Coordinates evidence-grounded AI explanation generation for an already
 * ownership-verified finding:
 * 1. Reuses the latest stored completed explanation matching the exact `mode`
 *    unless `forceRefresh` is true (prevents Simple/Developer cache collisions).
 * 2. Enforces durable daily fair-use AI quotas per authenticated user.
 * 3. Quota charging policy:
 *    - Cached responses do NOT consume daily AI quota.
 *    - Deterministic-only fallback (`providerId === 'rule-fallback'`) does NOT consume quota.
 *    - Quota-exhausted fallback (no external attempt) does NOT consume additional quota.
 *    - Any external provider attempt (including an unsuccessful attempt that fails or
 *      degrades to fallback) DOES consume 1 daily AI quota credit to prevent abuse loops.
 * 4. Persists results via PostgreSQL repository and records safe audit activity.
 */
export class AIExplanationService {
  private readonly adapter: AIProviderAdapter;
  private readonly repository: AIExplanationRepository;
  private readonly maxAiRequestsPerUserPerDay: number;
  private readonly enableRuleFallback: boolean;
  private readonly ruleFallback = new RuleBasedExplanationAdapter();
  private readonly now: () => Date;

  constructor(options: AIExplanationServiceOptions) {
    this.adapter = options.adapter;
    this.repository = options.repository;
    this.maxAiRequestsPerUserPerDay = options.maxAiRequestsPerUserPerDay;
    this.enableRuleFallback = options.enableRuleFallback;
    this.now = options.now ?? (() => new Date());
  }

  async getLatestExplanation(input: {
    userId: string;
    findingId: string;
    mode?: InterfaceMode;
  }): Promise<{ explanation: AIExplanationRecord | null; usage: AIUsageSummary }> {
    const periodKey = getUtcDateKey(this.now());
    const [explanation, usedToday] = await Promise.all([
      this.repository.findLatestByFindingForUser(input.findingId, input.userId, input.mode),
      this.repository.getDailyAIRequestCount(input.userId, periodKey),
    ]);
    return {
      explanation,
      usage: buildUsage(usedToday, this.maxAiRequestsPerUserPerDay),
    };
  }

  async explainFinding(input: {
    userId: string;
    finding: FindingRecord;
    mode: InterfaceMode;
    forceRefresh?: boolean;
  }): Promise<ExplainFindingServiceResult> {
    const periodKey = getUtcDateKey(this.now());
    const usedBefore = await this.repository.getDailyAIRequestCount(input.userId, periodKey);

    // 1. Mode-aware cache reuse: never serve a Simple response for Developer or vice versa
    if (!input.forceRefresh) {
      const existing = await this.repository.findLatestByFindingForUser(
        input.finding.id,
        input.userId,
        input.mode
      );
      if (existing && existing.status === 'completed' && existing.mode === input.mode) {
        return {
          explanation: existing,
          usedRuleFallback: false,
          fallbackReason: null,
          cached: true,
          warnings: [],
          usage: buildUsage(usedBefore, this.maxAiRequestsPerUserPerDay),
        };
      }
    }

    const requestPayload = {
      mode: input.mode,
      finding: {
        id: input.finding.id,
        category: input.finding.category,
        sourceEngine: input.finding.sourceEngine,
        ruleId: input.finding.ruleId,
        title: input.finding.title,
        description: input.finding.description,
        severity: input.finding.severity,
        priority: input.finding.priority,
        priorityReason: input.finding.priorityReason,
        evidence: input.finding.evidence,
        affectedUrl: input.finding.affectedUrl,
        affectedElement: input.finding.affectedElement,
        metricValue: input.finding.metricValue,
        metricUnit: input.finding.metricUnit,
        recommendedAction: input.finding.recommendedAction,
        documentationUrl: input.finding.documentationUrl,
      },
    };

    const isLocalRuleOnly = this.adapter.providerId === 'rule-fallback';

    // 2. Enforce daily fair-use quota before calling any external LLM
    if (!isLocalRuleOnly && usedBefore >= this.maxAiRequestsPerUserPerDay) {
      if (!this.enableRuleFallback) {
        throw new AIQuotaExceededError(usedBefore, this.maxAiRequestsPerUserPerDay);
      }

      const fallbackResult = await this.ruleFallback.explainFinding(
        requestPayload,
        'DAILY_QUOTA_EXCEEDED'
      );
      const saved = await this.repository.saveExplanation({
        findingId: input.finding.id,
        userId: input.userId,
        provider: fallbackResult.provider,
        model: fallbackResult.model,
        mode: input.mode,
        output: fallbackResult.output,
        status: 'fallback',
      });
      await this.recordActivitySafe(input.userId, 'ai_explanation_fallback_quota', input.finding.id, {
        provider: saved.provider,
        mode: input.mode,
        fallbackReason: 'DAILY_QUOTA_EXCEEDED',
      });

      return {
        explanation: saved,
        usedRuleFallback: true,
        fallbackReason: 'DAILY_QUOTA_EXCEEDED',
        cached: false,
        warnings: [
          `Daily AI limit reached (${usedBefore}/${this.maxAiRequestsPerUserPerDay}). Showing deterministic rule-based guidance instead.`,
        ],
        usage: buildUsage(usedBefore, this.maxAiRequestsPerUserPerDay),
      };
    }

    // 3. Increment daily AI usage ONLY when an external provider call is attempted
    //    (including unsuccessful attempts that fail or degrade to fallback).
    let usedAfter = usedBefore;
    if (!isLocalRuleOnly) {
      usedAfter = await this.repository.incrementDailyAIRequestCount(input.userId, periodKey);
    }

    // 4. Invoke configured adapter (Gemini or rule-fallback)
    let response;
    try {
      response = await this.adapter.explainFinding(requestPayload);
    } catch (err) {
      if (err instanceof AIProviderError) {
        await this.recordActivitySafe(input.userId, 'ai_explanation_failed', input.finding.id, {
          provider: this.adapter.providerId,
          mode: input.mode,
          errorCode: err.code,
        });
      }
      throw err;
    }

    const status = response.usedRuleFallback ? 'fallback' : 'completed';
    const saved = await this.repository.saveExplanation({
      findingId: input.finding.id,
      userId: input.userId,
      provider: response.provider,
      model: response.model,
      mode: input.mode,
      output: response.output,
      status,
    });

    await this.recordActivitySafe(
      input.userId,
      response.usedRuleFallback ? 'ai_explanation_fallback' : 'ai_explanation_generated',
      input.finding.id,
      {
        provider: saved.provider,
        model: saved.model,
        mode: input.mode,
        fallbackReason: response.fallbackReason ?? null,
      }
    );

    return {
      explanation: saved,
      usedRuleFallback: response.usedRuleFallback,
      fallbackReason: response.fallbackReason ?? null,
      cached: false,
      warnings: response.warnings ?? [],
      usage: buildUsage(usedAfter, this.maxAiRequestsPerUserPerDay),
    };
  }

  private async recordActivitySafe(
    userId: string,
    action: string,
    resourceId: string,
    metadataSafe: Record<string, string | number | boolean | null>
  ): Promise<void> {
    if (!this.repository.recordAIActivity) return;
    try {
      await this.repository.recordAIActivity({
        userId,
        action,
        resourceId,
        metadataSafe,
      });
    } catch {
      // Never break user response solely because safe audit logging failed.
    }
  }
}
