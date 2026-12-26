import 'server-only';

import { isPostgresConfigured } from '@/lib/env/server';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import type {
  FixProposalBundle,
  FixProposalRecord,
  FixProposalStatus,
  FixProposalValidationMeta,
  FixReviewDecision,
  FixReviewRecord,
  MvpFixProposalType,
} from '@/types/domain';

export type FixConflictCode =
  | 'ALREADY_APPROVED'
  | 'ALREADY_REJECTED'
  | 'INVALID_STATE_TRANSITION'
  | 'PATCH_HASH_MISMATCH'
  | 'CONCURRENT_CONFLICT'
  | 'REVOKE_CONFIRMATION_REQUIRED'
  | 'REASON_REQUIRED';

export class FixConflictError extends Error {
  constructor(
    public readonly code: FixConflictCode,
    public readonly safeMessage: string
  ) {
    super(safeMessage);
    this.name = 'FixConflictError';
  }
}

export interface CreateFixProposalInput {
  findingId: string;
  userId: string;
  status: 'PENDING_APPROVAL';
  proposalType: MvpFixProposalType;
  patchContent: string | null;
  patchHash: string;
  assumptions: string[];
  limitations: string[];
  validation: FixProposalValidationMeta;
}

export interface TransitionProposalWithReviewInput {
  proposalId: string;
  userId: string;
  expectedFromStatus: FixProposalStatus;
  targetStatus: FixProposalStatus;
  expectedVersion: number;
  expectedPatchHash: string;
  decision: FixReviewDecision;
  comment: string | null;
  activityAction: string;
  activityMetadataSafe: Record<string, string | number | boolean | null>;
}

/**
 * Persistent PostgreSQL repository contract for Stage 4 Fix Approval Centre
 * (`fix_proposals`, `fix_reviews`, `activity_logs`, `usage_limits`).
 *
 * Firestore is NOT used, and no in-memory fallback impersonates persistence.
 * Concrete PostgreSQL implementations MUST execute `transitionProposalWithReview`
 * inside a single ACID transaction with `SET LOCAL app.current_user_id`,
 * row-level locking (`SELECT ... FOR UPDATE`) or conditional UPDATE verifying
 * `status = expectedFromStatus`, `version = expectedVersion`, and
 * `patch_hash = expectedPatchHash`, incrementing `version` by 1, and
 * performing append-only insertion into `fix_reviews`.
 */
export interface FixProposalRepository {
  createProposal(input: CreateFixProposalInput): Promise<FixProposalRecord>;
  listByUser(userId: string, status?: FixProposalStatus): Promise<FixProposalRecord[]>;
  listByFindingForUser(
    findingId: string,
    userId: string,
    status?: FixProposalStatus
  ): Promise<FixProposalRecord[]>;
  findBundleByIdForUser(proposalId: string, userId: string): Promise<FixProposalBundle | null>;
  findProposalByIdForUser(proposalId: string, userId: string): Promise<FixProposalRecord | null>;
  transitionProposalWithReview(
    input: TransitionProposalWithReviewInput
  ): Promise<{ proposal: FixProposalRecord; review: FixReviewRecord }>;
  getDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  incrementDailyAIRequestCount(userId: string, periodStartDate: string): Promise<number>;
  recordActivity?(input: {
    userId: string;
    action: string;
    resourceType: 'fix_proposal';
    resourceId: string;
    metadataSafe: Record<string, string | number | boolean | null>;
  }): Promise<void>;
}

export function getFixProposalRepository(): FixProposalRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  // Live SQL Connect / PostgreSQL implementation binds here after cloud provisioning.
  throw new DatabaseNotConfiguredError();
}
