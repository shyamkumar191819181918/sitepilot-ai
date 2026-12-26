import 'server-only';

import type { AIRecommendationsRepository } from '@/lib/db/ai-repository';
import type { AIRecommendationsRecord, FindingRecord, InterfaceMode } from '@/types/domain';
import { AIQuotaExceededError, type AIUsageSummary } from './explanation-service';
import { RuleBasedExplanationAdapter } from './provider-adapter';
import { AIProviderError, type AIProviderAdapter } from './types';

export interface RecommendationsServiceResult {
  recommendations: AIRecommendationsRecord;
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  cached: boolean;
  warnings: string[];
  usage: AIUsageSummary;
}

export interface AIRecommendationServiceOptions {
  adapter: AIProviderAdapter;
  repository: AIRecommendationsRepository;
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
 * Coordinates evidence-grounded, prioritised recommendation generation for an
 * already ownership-verified finding. Shares the exact same mode-aware caching,
 * durable daily AI quota policy, fallback behavior, and safe audit logging as
 * `AIExplanationService`.
 */
export class AIRecommendationService {
  private readonly adapter: AIProviderAdapter;
  private readonly repository: AIRecommendationsRepository;
  private readonly maxAiRequestsPerUserPerDay: number;
  private readonly enableRuleFallback: boolean;
  private readonly ruleFallback = new RuleBasedExplanationAdapter();
  private readonly now: () => Date;

  constructor(options: AIRecommendationServiceOptions) {
    this.adapter = options.adapter;
    this.repository = options.repository;
    this.maxAiRequestsPerUserPerDay = options.maxAiRequestsPerUserPerDay;
    this.enableRuleFallback = options.enableRuleFallback;
    this.now = options.now ?? (() => new Date());
  }

  async getLatestRecommendations(input: {
    userId: string;
    findingId: string;
    mode: InterfaceMode;
  }): Promise<{ recommendations: AIRecommendationsRecord | null; usage: AIUsageSummary }> {
    const periodKey = getUtcDateKey(this.now());
    const [recommendations, usedToday] = await Promise.all([
      this.repository.findLatestByFindingForUser(input.findingId, input.userId, input.mode),
      this.repository.getDailyAIRequestCount(input.userId, periodKey),
    ]);
    return {
      recommendations,
      usage: buildUsage(usedToday, this.maxAiRequestsPerUserPerDay),
    };
  }

  async generateForFinding(input: {
    userId: string;
    finding: FindingRecord;
    mode: InterfaceMode;
    forceRefresh?: boolean;
  }): Promise<RecommendationsServiceResult> {
    const periodKey = getUtcDateKey(this.now());
    const usedBefore = await this.repository.getDailyAIRequestCount(input.userId, periodKey);

    if (!input.forceRefresh) {
      const existing = await this.repository.findLatestByFindingForUser(
        input.finding.id,
        input.userId,
        input.mode
      );
      if (existing && existing.status === 'completed' && existing.mode === input.mode) {
        return {
          recommendations: existing,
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

    if (!isLocalRuleOnly && usedBefore >= this.maxAiRequestsPerUserPerDay) {
      if (!this.enableRuleFallback) {
        throw new AIQuotaExceededError(usedBefore, this.maxAiRequestsPerUserPerDay);
      }

      const fallbackResult = await this.ruleFallback.generateRecommendations(
        requestPayload,
        'DAILY_QUOTA_EXCEEDED'
      );
      const saved = await this.repository.saveRecommendations({
        findingId: input.finding.id,
        userId: input.userId,
        provider: fallbackResult.provider,
        model: fallbackResult.model,
        mode: input.mode,
        output: fallbackResult.output,
        status: 'fallback',
      });
      await this.recordActivitySafe(
        input.userId,
        'ai_recommendations_fallback_quota',
        input.finding.id,
        {
          provider: saved.provider,
          mode: input.mode,
          fallbackReason: 'DAILY_QUOTA_EXCEEDED',
        }
      );

      return {
        recommendations: saved,
        usedRuleFallback: true,
        fallbackReason: 'DAILY_QUOTA_EXCEEDED',
        cached: false,
        warnings: [
          `Daily AI limit reached (${usedBefore}/${this.maxAiRequestsPerUserPerDay}). Showing deterministic rule-based recommendations instead.`,
        ],
        usage: buildUsage(usedBefore, this.maxAiRequestsPerUserPerDay),
      };
    }

    // External provider attempts consume 1 daily AI quota credit (including failures/fallbacks)
    let usedAfter = usedBefore;
    if (!isLocalRuleOnly) {
      usedAfter = await this.repository.incrementDailyAIRequestCount(input.userId, periodKey);
    }

    let response;
    try {
      response = this.adapter.generateRecommendations
        ? await this.adapter.generateRecommendations(requestPayload)
        : await this.ruleFallback.generateRecommendations(requestPayload, 'AI_PROVIDER_UNSUPPORTED');
    } catch (err) {
      if (err instanceof AIProviderError) {
        await this.recordActivitySafe(input.userId, 'ai_recommendations_failed', input.finding.id, {
          provider: this.adapter.providerId,
          mode: input.mode,
          errorCode: err.code,
        });
      }
      throw err;
    }

    const status = response.usedRuleFallback ? 'fallback' : 'completed';
    const saved = await this.repository.saveRecommendations({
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
      response.usedRuleFallback ? 'ai_recommendations_fallback' : 'ai_recommendations_generated',
      input.finding.id,
      {
        provider: saved.provider,
        model: saved.model,
        mode: input.mode,
        fallbackReason: response.fallbackReason ?? null,
      }
    );

    return {
      recommendations: saved,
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
