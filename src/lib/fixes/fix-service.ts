import 'server-only';

import { AIQuotaExceededError, type AIUsageSummary } from '@/lib/ai/explanation-service';
import { RuleBasedExplanationAdapter } from '@/lib/ai/provider-adapter';
import { AIProviderError, type AIProviderAdapter } from '@/lib/ai/types';
import {
  FixConflictError,
  type FixProposalRepository,
} from '@/lib/db/fix-repository';
import { computeCanonicalPatchHash, verifyPatchHash } from '@/lib/fixes/patch-hash';
import { canTransitionFixProposal } from '@/lib/validation/schemas';
import type {
  FindingRecord,
  FixProposalBundle,
  FixProposalRecord,
  FixProposalStatus,
  FixReviewRecord,
  InterfaceMode,
} from '@/types/domain';

export interface GenerateFixProposalResult {
  proposal: FixProposalRecord;
  findingSummary: {
    id: string;
    ruleId: string;
    category: FindingRecord['category'];
    severity: FindingRecord['severity'];
    priority: number;
    title: string;
  };
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  warnings: string[];
  usage: AIUsageSummary;
  appliedToExternalSite: false;
}

export interface ReviewDecisionResult {
  proposal: FixProposalRecord;
  review: FixReviewRecord;
  appliedToExternalSite: false;
}

export interface FixProposalServiceOptions {
  /**
   * Optional AI adapter: required ONLY for `generateProposal`.
   * Read, approve, reject, revoke, and reopen operations MUST NOT require or
   * construct an AI provider adapter.
   */
  adapter?: AIProviderAdapter;
  repository: FixProposalRepository;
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
 * Coordinates Stage 4 Fix Approval Centre workflows:
 * - Generates evidence-grounded MVP proposals (`recommendation` | `code_snippet`).
 * - Assigns initial status `PENDING_APPROVAL` and canonical SHA-256 `patchHash`
 *   covering the complete reviewable proposal content.
 * - Enforces server-side state machine transitions, constant-time `expectedPatchHash`
 *   verification, optimistic concurrency `expectedVersion` checks, explicit
 *   confirmation + reason for Revoke and Reopen, and immutable append-only review
 *   history inside repository transactions.
 * - Never executes code, modifies external websites, or interacts with GitHub.
 */
export class FixProposalService {
  private readonly adapter?: AIProviderAdapter;
  private readonly repository: FixProposalRepository;
  private readonly maxAiRequestsPerUserPerDay: number;
  private readonly enableRuleFallback: boolean;
  private readonly ruleFallback = new RuleBasedExplanationAdapter();
  private readonly now: () => Date;

  constructor(options: FixProposalServiceOptions) {
    this.adapter = options.adapter;
    this.repository = options.repository;
    this.maxAiRequestsPerUserPerDay = options.maxAiRequestsPerUserPerDay;
    this.enableRuleFallback = options.enableRuleFallback;
    this.now = options.now ?? (() => new Date());
  }

  async generateProposal(input: {
    userId: string;
    finding: FindingRecord;
    mode: InterfaceMode;
  }): Promise<GenerateFixProposalResult> {
    if (!this.adapter) {
      throw new AIProviderError(
        'AI_NOT_CONFIGURED',
        'No AI provider adapter was supplied for fix proposal generation.',
        false
      );
    }

    const periodKey = getUtcDateKey(this.now());
    const usedBefore = await this.repository.getDailyAIRequestCount(input.userId, periodKey);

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

    let response;
    let usedAfter = usedBefore;
    let quotaFallbackWarning: string | null = null;

    if (!isLocalRuleOnly && usedBefore >= this.maxAiRequestsPerUserPerDay) {
      if (!this.enableRuleFallback) {
        throw new AIQuotaExceededError(usedBefore, this.maxAiRequestsPerUserPerDay);
      }
      response = await this.ruleFallback.generateFixProposal(
        requestPayload,
        'DAILY_QUOTA_EXCEEDED'
      );
      quotaFallbackWarning = `Daily AI limit reached (${usedBefore}/${this.maxAiRequestsPerUserPerDay}). Created a deterministic recommendation proposal instead.`;
    } else {
      // Same quota charging policy as Stage 3: external attempts charge 1 credit.
      // Note: if the subsequent repository write fails after provider execution,
      // the credit remains charged until a coordinated quota-accounting design exists.
      if (!isLocalRuleOnly) {
        usedAfter = await this.repository.incrementDailyAIRequestCount(input.userId, periodKey);
      }
      try {
        response = this.adapter.generateFixProposal
          ? await this.adapter.generateFixProposal(requestPayload)
          : await this.ruleFallback.generateFixProposal(requestPayload, 'AI_PROVIDER_UNSUPPORTED');
      } catch (err) {
        if (err instanceof AIProviderError) {
          await this.recordActivitySafe(input.userId, 'fix_proposal_failed', input.finding.id, {
            provider: this.adapter.providerId,
            mode: input.mode,
            errorCode: err.code,
          });
        }
        throw err;
      }
    }

    const patchHash = computeCanonicalPatchHash({
      findingId: input.finding.id,
      ruleId: input.finding.ruleId,
      proposalType: response.output.proposal_type,
      sourceAvailability: response.sourceAvailability,
      isIllustrative: response.isIllustrative,
      title: response.output.title,
      summary: response.output.summary,
      rationale: response.output.rationale,
      actionSteps: response.output.action_steps,
      targetSelector: response.output.target_selector,
      originalSnippet: response.output.original_snippet,
      patchContent: response.output.patch_content,
      language: response.output.language,
      assumptions: response.output.assumptions,
      limitations: response.output.limitations,
      documentationLinks: response.output.documentation_links,
    });

    const warnings = [...(response.warnings ?? [])];
    if (quotaFallbackWarning) warnings.unshift(quotaFallbackWarning);

    const proposal = await this.repository.createProposal({
      findingId: input.finding.id,
      userId: input.userId,
      status: 'PENDING_APPROVAL',
      proposalType: response.output.proposal_type,
      patchContent: response.output.patch_content,
      patchHash,
      assumptions: response.output.assumptions,
      limitations: response.output.limitations,
      validation: {
        title: response.output.title,
        summary: response.output.summary,
        rationale: response.output.rationale,
        actionSteps: response.output.action_steps,
        originalSnippet: response.output.original_snippet,
        targetSelector: response.output.target_selector,
        sourceAvailability: response.sourceAvailability,
        isIllustrative: response.isIllustrative,
        language: response.output.language,
        provider: response.provider,
        model: response.model,
        mode: input.mode,
        usedRuleFallback: response.usedRuleFallback,
        fallbackReason: response.fallbackReason ?? null,
        warnings,
        documentationLinks: response.output.documentation_links,
        appliedToExternalSite: false,
      },
    });

    await this.recordActivitySafe(
      input.userId,
      quotaFallbackWarning
        ? 'fix_proposal_fallback_quota'
        : response.usedRuleFallback
          ? 'fix_proposal_fallback'
          : 'fix_proposal_created',
      proposal.id,
      {
        findingId: input.finding.id,
        proposalType: proposal.proposalType,
        patchHash: proposal.patchHash,
        provider: response.provider,
        mode: input.mode,
      }
    );

    return {
      proposal,
      findingSummary: {
        id: input.finding.id,
        ruleId: input.finding.ruleId,
        category: input.finding.category,
        severity: input.finding.severity,
        priority: input.finding.priority,
        title: input.finding.title,
      },
      usedRuleFallback: response.usedRuleFallback,
      fallbackReason: response.fallbackReason ?? null,
      warnings,
      usage: buildUsage(usedAfter, this.maxAiRequestsPerUserPerDay),
      appliedToExternalSite: false,
    };
  }

  async listProposals(input: {
    userId: string;
    status?: FixProposalStatus;
  }): Promise<FixProposalRecord[]> {
    return this.repository.listByUser(input.userId, input.status);
  }

  async listProposalsByFinding(input: {
    userId: string;
    findingId: string;
    status?: FixProposalStatus;
  }): Promise<FixProposalRecord[]> {
    return this.repository.listByFindingForUser(input.findingId, input.userId, input.status);
  }

  async getProposalBundle(input: {
    userId: string;
    proposalId: string;
  }): Promise<FixProposalBundle | null> {
    return this.repository.findBundleByIdForUser(input.proposalId, input.userId);
  }

  async approveProposal(input: {
    userId: string;
    proposalId: string;
    expectedPatchHash: string;
    expectedVersion: number;
    comment?: string;
  }): Promise<ReviewDecisionResult | null> {
    const current = await this.repository.findProposalByIdForUser(input.proposalId, input.userId);
    if (!current) return null;

    if (!verifyPatchHash(input.expectedPatchHash, current.patchHash)) {
      await this.recordConflictSafe(input.userId, current.id, 'PATCH_HASH_MISMATCH');
      throw new FixConflictError(
        'PATCH_HASH_MISMATCH',
        'Proposal content hash does not match the version you reviewed. Reload the proposal before approving.'
      );
    }

    if (current.version !== input.expectedVersion) {
      await this.recordConflictSafe(input.userId, current.id, 'CONCURRENT_CONFLICT');
      throw new FixConflictError(
        'CONCURRENT_CONFLICT',
        `Proposal version changed (expected v${input.expectedVersion}, current v${current.version}). Reload the latest proposal before approving.`
      );
    }

    if (current.status === 'APPROVED') {
      await this.recordConflictSafe(input.userId, current.id, 'ALREADY_APPROVED');
      throw new FixConflictError(
        'ALREADY_APPROVED',
        'This proposal version has already been approved.'
      );
    }

    if (current.status !== 'PENDING_APPROVAL' || !canTransitionFixProposal(current.status, 'APPROVED')) {
      await this.recordConflictSafe(input.userId, current.id, 'INVALID_STATE_TRANSITION');
      throw new FixConflictError(
        'INVALID_STATE_TRANSITION',
        `Cannot approve a proposal in status "${current.status}".`
      );
    }

    const res = await this.repository.transitionProposalWithReview({
      proposalId: current.id,
      userId: input.userId,
      expectedFromStatus: 'PENDING_APPROVAL',
      targetStatus: 'APPROVED',
      expectedVersion: input.expectedVersion,
      expectedPatchHash: current.patchHash,
      decision: 'APPROVED',
      comment: input.comment?.trim() || null,
      activityAction: 'fix_proposal_approved',
      activityMetadataSafe: {
        findingId: current.findingId,
        patchHash: current.patchHash,
        fromVersion: input.expectedVersion,
        appliedToExternalSite: false,
      },
    });

    return {
      proposal: res.proposal,
      review: res.review,
      appliedToExternalSite: false,
    };
  }

  async rejectProposal(input: {
    userId: string;
    proposalId: string;
    expectedPatchHash: string;
    expectedVersion: number;
    comment?: string;
    revoke?: boolean;
    confirmed?: boolean;
  }): Promise<ReviewDecisionResult | null> {
    const current = await this.repository.findProposalByIdForUser(input.proposalId, input.userId);
    if (!current) return null;

    if (!verifyPatchHash(input.expectedPatchHash, current.patchHash)) {
      await this.recordConflictSafe(input.userId, current.id, 'PATCH_HASH_MISMATCH');
      throw new FixConflictError(
        'PATCH_HASH_MISMATCH',
        'Proposal content hash does not match the version you reviewed. Reload the proposal before rejecting.'
      );
    }

    if (current.version !== input.expectedVersion) {
      await this.recordConflictSafe(input.userId, current.id, 'CONCURRENT_CONFLICT');
      throw new FixConflictError(
        'CONCURRENT_CONFLICT',
        `Proposal version changed (expected v${input.expectedVersion}, current v${current.version}). Reload the latest proposal before rejecting.`
      );
    }

    if (current.status === 'REJECTED') {
      await this.recordConflictSafe(input.userId, current.id, 'ALREADY_REJECTED');
      throw new FixConflictError(
        'ALREADY_REJECTED',
        'This proposal has already been rejected.'
      );
    }

    if (current.status === 'APPROVED') {
      if (!input.revoke || !input.confirmed) {
        throw new FixConflictError(
          'REVOKE_CONFIRMATION_REQUIRED',
          'Revoking an approved proposal requires explicit confirmation.'
        );
      }
      const trimmedReason = input.comment?.trim() ?? '';
      if (trimmedReason.length < 3) {
        throw new FixConflictError(
          'REASON_REQUIRED',
          'Provide a brief reason (at least 3 characters) to revoke an approval.'
        );
      }
      if (!canTransitionFixProposal('APPROVED', 'REJECTED')) {
        throw new FixConflictError(
          'INVALID_STATE_TRANSITION',
          'Revoking approval is not permitted for this proposal.'
        );
      }

      const res = await this.repository.transitionProposalWithReview({
        proposalId: current.id,
        userId: input.userId,
        expectedFromStatus: 'APPROVED',
        targetStatus: 'REJECTED',
        expectedVersion: input.expectedVersion,
        expectedPatchHash: current.patchHash,
        decision: 'REVOKED',
        comment: trimmedReason,
        activityAction: 'fix_proposal_approval_revoked',
        activityMetadataSafe: {
          findingId: current.findingId,
          patchHash: current.patchHash,
          fromVersion: input.expectedVersion,
          appliedToExternalSite: false,
        },
      });

      return {
        proposal: res.proposal,
        review: res.review,
        appliedToExternalSite: false,
      };
    }

    if (current.status !== 'PENDING_APPROVAL' || !canTransitionFixProposal(current.status, 'REJECTED')) {
      await this.recordConflictSafe(input.userId, current.id, 'INVALID_STATE_TRANSITION');
      throw new FixConflictError(
        'INVALID_STATE_TRANSITION',
        `Cannot reject a proposal in status "${current.status}".`
      );
    }

    const res = await this.repository.transitionProposalWithReview({
      proposalId: current.id,
      userId: input.userId,
      expectedFromStatus: 'PENDING_APPROVAL',
      targetStatus: 'REJECTED',
      expectedVersion: input.expectedVersion,
      expectedPatchHash: current.patchHash,
      decision: 'REJECTED',
      comment: input.comment?.trim() || null,
      activityAction: 'fix_proposal_rejected',
      activityMetadataSafe: {
        findingId: current.findingId,
        patchHash: current.patchHash,
        fromVersion: input.expectedVersion,
        appliedToExternalSite: false,
      },
    });

    return {
      proposal: res.proposal,
      review: res.review,
      appliedToExternalSite: false,
    };
  }

  async reopenProposal(input: {
    userId: string;
    proposalId: string;
    expectedPatchHash: string;
    expectedVersion: number;
    comment: string;
    confirmed: boolean;
  }): Promise<ReviewDecisionResult | null> {
    const current = await this.repository.findProposalByIdForUser(input.proposalId, input.userId);
    if (!current) return null;

    if (!verifyPatchHash(input.expectedPatchHash, current.patchHash)) {
      await this.recordConflictSafe(input.userId, current.id, 'PATCH_HASH_MISMATCH');
      throw new FixConflictError(
        'PATCH_HASH_MISMATCH',
        'Proposal content hash does not match the version you reviewed. Reload the proposal before reopening.'
      );
    }

    if (current.version !== input.expectedVersion) {
      await this.recordConflictSafe(input.userId, current.id, 'CONCURRENT_CONFLICT');
      throw new FixConflictError(
        'CONCURRENT_CONFLICT',
        `Proposal version changed (expected v${input.expectedVersion}, current v${current.version}). Reload the latest proposal before reopening.`
      );
    }

    if (!input.confirmed) {
      throw new FixConflictError(
        'REVOKE_CONFIRMATION_REQUIRED',
        'Explicit confirmation is required to reopen a rejected proposal.'
      );
    }

    const trimmedReason = input.comment.trim();
    if (trimmedReason.length < 3) {
      throw new FixConflictError(
        'REASON_REQUIRED',
        'Provide a brief reason (at least 3 characters) to reopen a rejected proposal.'
      );
    }

    if (
      current.status !== 'REJECTED' ||
      !canTransitionFixProposal(current.status, 'PENDING_APPROVAL')
    ) {
      await this.recordConflictSafe(input.userId, current.id, 'INVALID_STATE_TRANSITION');
      throw new FixConflictError(
        'INVALID_STATE_TRANSITION',
        `Cannot reopen a proposal in status "${current.status}".`
      );
    }

    const res = await this.repository.transitionProposalWithReview({
      proposalId: current.id,
      userId: input.userId,
      expectedFromStatus: 'REJECTED',
      targetStatus: 'PENDING_APPROVAL',
      expectedVersion: input.expectedVersion,
      expectedPatchHash: current.patchHash,
      decision: 'REOPENED',
      comment: trimmedReason,
      activityAction: 'fix_proposal_reopened',
      activityMetadataSafe: {
        findingId: current.findingId,
        patchHash: current.patchHash,
        fromVersion: input.expectedVersion,
        appliedToExternalSite: false,
      },
    });

    return {
      proposal: res.proposal,
      review: res.review,
      appliedToExternalSite: false,
    };
  }

  private async recordConflictSafe(userId: string, proposalId: string, code: string) {
    await this.recordActivitySafe(userId, 'fix_review_conflict', proposalId, { code });
  }

  private async recordActivitySafe(
    userId: string,
    action: string,
    resourceId: string,
    metadataSafe: Record<string, string | number | boolean | null>
  ): Promise<void> {
    if (!this.repository.recordActivity) return;
    try {
      await this.repository.recordActivity({
        userId,
        action,
        resourceType: 'fix_proposal',
        resourceId,
        metadataSafe,
      });
    } catch {
      // Safe audit logging failures must not silently corrupt core review responses.
    }
  }
}
