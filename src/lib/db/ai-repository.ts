import 'server-only';

import { isPostgresConfigured } from '@/lib/env/server';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import type { AIExplanationOutput, AIRecommendationsOutput } from '@/lib/validation/schemas';
import type {
  AIExplanationRecord,
  AIExplanationStatus,
  AIRecommendationsRecord,
  InterfaceMode,
} from '@/types/domain';

/**
 * Persistent PostgreSQL repository contract for AI explanations, daily AI
 * fair-use counters, and security-relevant AI activity logs
 * (SITEPILOT_MASTER_SPEC.md §11 — tables `ai_explanations`, `usage_limits`, `activity_logs`).
 *
 * Firestore is NOT used, and no in-memory fallback impersonates persistence.
 */
export interface AIExplanationRepository {
  findLatestByFindingForUser(
    findingId: string,
    userId: string,
    mode?: InterfaceMode
  ): Promise<AIExplanationRecord | null>;
  saveExplanation(input: {
    findingId: string;
    userId: string;
    provider: string;
    model: string | null;
    mode?: InterfaceMode;
    output: AIExplanationOutput;
    status: AIExplanationStatus;
  }): Promise<AIExplanationRecord>;
  getDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  incrementDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  recordAIActivity?(input: {
    userId: string;
    action: string;
    resourceId: string;
    metadataSafe: Record<string, string | number | boolean | null>;
  }): Promise<void>;
}

/**
 * Persistent PostgreSQL repository contract for structured finding recommendations.
 * Shares `usage_limits` and `activity_logs` with AI explanations.
 * Firestore is NOT used, and no in-memory fallback impersonates persistence.
 */
export interface AIRecommendationsRepository {
  findLatestByFindingForUser(
    findingId: string,
    userId: string,
    mode: InterfaceMode
  ): Promise<AIRecommendationsRecord | null>;
  saveRecommendations(input: {
    findingId: string;
    userId: string;
    provider: string;
    model: string | null;
    mode: InterfaceMode;
    output: AIRecommendationsOutput;
    status: AIExplanationStatus;
  }): Promise<AIRecommendationsRecord>;
  getDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  incrementDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  recordAIActivity?(input: {
    userId: string;
    action: string;
    resourceId: string;
    metadataSafe: Record<string, string | number | boolean | null>;
  }): Promise<void>;
}

export function getAIExplanationRepository(): AIExplanationRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  // Live SQL Connect / PostgreSQL implementation binds here after cloud provisioning.
  throw new DatabaseNotConfiguredError();
}

export function getAIRecommendationsRepository(): AIRecommendationsRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  // Live SQL Connect / PostgreSQL implementation binds here after cloud provisioning.
  throw new DatabaseNotConfiguredError();
}
