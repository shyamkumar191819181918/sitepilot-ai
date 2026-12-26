'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldX,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SeverityBadge } from '@/components/brand/severity-badge';
import { formatRelativeDate } from '@/lib/utils/cn';
import { safeDocumentationUrlSchema } from '@/lib/validation/schemas';
import { FixDecisionBadge, FixStatusBadge, FixTypeBadge } from './fix-badges';
import { FixPreview } from './fix-preview';
import type { FixProposalBundle, InterfaceMode } from '@/types/domain';

export interface FixDetailViewProps {
  mode: InterfaceMode;
  bundle: FixProposalBundle | null;
  loading?: boolean;
  error?: string | null;
  unavailable?: boolean;
  conflictMessage?: string | null;
  submitting?: boolean;
  successMessage?: string | null;
  comment?: string;
  confirmChecked?: boolean;
  onCommentChange?: (value: string) => void;
  onConfirmCheckedChange?: (checked: boolean) => void;
  onApprove?: () => void;
  onReject?: (revoke: boolean) => void;
  onReopen?: () => void;
  onReload?: () => void;
}

export function FixDetailView({
  mode,
  bundle,
  loading = false,
  error = null,
  unavailable = false,
  conflictMessage = null,
  submitting = false,
  successMessage = null,
  comment = '',
  confirmChecked = false,
  onCommentChange,
  onConfirmCheckedChange,
  onApprove,
  onReject,
  onReopen,
  onReload,
}: FixDetailViewProps) {
  if (loading) {
    return <div className="py-10 text-xs text-text-secondary">Loading fix proposal…</div>;
  }

  if (unavailable) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/fixes">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Fix Centre
          </Button>
        </Link>
        <Alert variant="warning" title="Fix proposal unavailable">
          {error ??
            'Fix Approval Centre requires configured Firebase Authentication and PostgreSQL persistence.'}
        </Alert>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/fixes">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Fix Centre
          </Button>
        </Link>
        <Alert variant="error" title="Could not load fix proposal">
          {error}
        </Alert>
      </div>
    );
  }

  if (!bundle) return null;

  const { proposal, finding, reviews } = bundle;
  const { validation } = proposal;
  const trimmedComment = comment.trim();
  const hasReason = trimmedComment.length >= 3;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-2">
        <Link
          href="/dashboard/fixes"
          className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Fix Approval Centre
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <FixStatusBadge status={proposal.status} />
          <FixTypeBadge
            proposalType={proposal.proposalType}
            isIllustrative={validation.isIllustrative}
          />
          {validation.usedRuleFallback ? (
            <Badge variant="warning">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              Rule-based fallback
            </Badge>
          ) : (
            <Badge variant="accent">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              AI proposal ({validation.provider}
              {validation.model ? ` · ${validation.model}` : ''})
            </Badge>
          )}
          <Badge variant="outline">
            {mode === 'developer' ? 'Developer Mode' : 'Simple Mode'}
          </Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-text-primary">
          {validation.title}
        </h1>
        <p className="text-xs leading-relaxed text-text-secondary">{validation.summary}</p>
      </div>

      {/* Persistent MVP boundary disclosure */}
      <Alert variant="info" title="Human Review Only — No External Website Changes">
        Approving this proposal records your review decision only (
        <code className="font-mono text-[11px]">appliedToExternalSite: false</code>). SitePilot AI
        does not automatically apply patches, execute code, connect to GitHub, or modify any
        external website in Stage 4.
      </Alert>

      {conflictMessage && (
        <Alert variant="warning" title="Review conflict or outdated version">
          <div className="space-y-2">
            <p>{conflictMessage}</p>
            {onReload && (
              <Button type="button" variant="outline" size="sm" onClick={onReload}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reload latest proposal
              </Button>
            )}
          </div>
        </Alert>
      )}

      {error && (
        <Alert variant="error" title="Action failed">
          {error}
        </Alert>
      )}

      {successMessage && <Alert variant="success">{successMessage}</Alert>}

      {validation.warnings.length > 0 && (
        <Alert variant="warning" title="Validation notes">
          <ul className="list-disc space-y-1 pl-4">
            {validation.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}

      {/* Finding Summary */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">Linked Audit Finding</CardTitle>
            <Link
              href={`/dashboard/scans/${encodeURIComponent(finding.scanId)}`}
              className="text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Open audit report
            </Link>
          </div>
          <CardDescription className="text-xs">{finding.title}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={finding.severity} />
            <Badge variant="outline">{finding.category}</Badge>
            <span className="font-mono text-[11px] text-text-muted">
              Priority {finding.priority}
            </span>
            {mode === 'developer' && (
              <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-blue-300">
                {finding.ruleId}
              </code>
            )}
          </div>
          <p className="leading-relaxed text-text-secondary">{finding.description}</p>
          {mode === 'developer' && (
            <div className="grid gap-2 text-[11px] sm:grid-cols-2">
              <div className="rounded border border-border-subtle bg-canvas/70 px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                  Canonical Patch Hash (v{proposal.version})
                </span>
                <code className="mt-0.5 block break-all font-mono text-text-primary">
                  {proposal.patchHash}
                </code>
              </div>
              <div className="rounded border border-border-subtle bg-canvas/70 px-3 py-2">
                <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                  Priority Basis
                </span>
                <span className="mt-0.5 block text-text-secondary">{finding.priorityReason}</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Proposed Solution & Safe Preview */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Proposed Solution &amp; Preview</CardTitle>
          <CardDescription className="text-xs">{validation.rationale}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FixPreview proposal={proposal} />

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Manual implementation &amp; verification steps
            </p>
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-text-secondary">
              {validation.actionSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          {(() => {
            const safeDocLinks = validation.documentationLinks.filter(
              (href) => safeDocumentationUrlSchema.safeParse(href).success
            );
            if (safeDocLinks.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-3">
                {safeDocLinks.map((href, idx) => (
                  <a
                    key={idx}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                  >
                    Reference documentation
                    {safeDocLinks.length > 1 ? ` ${idx + 1}` : ''}
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ))}
              </div>
            );
          })()}

          <div className="grid gap-3 border-t border-border-subtle pt-3 text-[11px] sm:grid-cols-2">
            {proposal.assumptions.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-text-secondary">Assumptions</p>
                <ul className="list-disc space-y-0.5 pl-4 text-text-muted">
                  {proposal.assumptions.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {proposal.limitations.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-text-secondary">Limitations</p>
                <ul className="list-disc space-y-0.5 pl-4 text-text-muted">
                  {proposal.limitations.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Review Decision Controls */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Review Decision</CardTitle>
          <CardDescription className="text-xs">
            Every decision is bound to patch hash{' '}
            <code className="font-mono text-[11px] text-blue-300">
              {proposal.patchHash.slice(0, 23)}…
            </code>{' '}
            and appended immutably to the review history.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="fix-review-comment" className="block text-xs font-medium text-text-secondary">
              {proposal.status === 'APPROVED' || proposal.status === 'REJECTED'
                ? 'Reason (required, 3–1000 characters)'
                : 'Review comment (optional, max 1000 characters)'}
            </label>
            <textarea
              id="fix-review-comment"
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => onCommentChange?.(e.target.value)}
              placeholder={
                proposal.status === 'APPROVED'
                  ? 'Explain why you are revoking this approval…'
                  : proposal.status === 'REJECTED'
                    ? 'Explain why you are reopening this proposal for review…'
                    : 'Add context for your review decision…'
              }
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-text-primary placeholder:text-text-muted focus:border-blue-500 focus:outline-none"
            />
          </div>

          {proposal.status === 'PENDING_APPROVAL' && (
            <div className="flex flex-wrap gap-2.5">
              <Button
                type="button"
                size="sm"
                loading={submitting}
                onClick={onApprove}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Approve proposal
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={submitting}
                onClick={() => onReject?.(false)}
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Reject proposal
              </Button>
            </div>
          )}

          {proposal.status === 'APPROVED' && (
            <div className="space-y-3">
              <label className="flex items-start gap-2 text-xs text-text-secondary">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => onConfirmCheckedChange?.(e.target.checked)}
                  className="mt-0.5 rounded border-border-subtle"
                />
                <span>
                  I confirm I want to revoke approval for this exact proposal version. Previous
                  review records and the original patch hash will be preserved.
                </span>
              </label>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={submitting}
                disabled={!confirmChecked || !hasReason}
                onClick={() => onReject?.(true)}
              >
                <ShieldX className="h-3.5 w-3.5" aria-hidden="true" />
                Revoke approval
              </Button>
            </div>
          )}

          {proposal.status === 'REJECTED' && (
            <div className="space-y-3">
              <label className="flex items-start gap-2 text-xs text-text-secondary">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => onConfirmCheckedChange?.(e.target.checked)}
                  className="mt-0.5 rounded border-border-subtle"
                />
                <span>
                  I confirm I want to reopen this proposal for review. To change the proposed code
                  itself, generate a new proposal instead.
                </span>
              </label>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={submitting}
                disabled={!confirmChecked || !hasReason}
                onClick={onReopen}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reopen for review
              </Button>
            </div>
          )}

          {(proposal.status === 'DRAFT' ||
            proposal.status === 'SUBMITTED_FOR_REVIEW' ||
            proposal.status === 'CLOSED' ||
            proposal.status === 'FAILED') && (
            <Alert variant="info" title="Review locked">
              Proposals in status <strong>{proposal.status}</strong> cannot be approved, rejected,
              or reopened in Stage 4.
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Immutable Review History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <History className="h-4 w-4 text-text-muted" aria-hidden="true" />
            Immutable Review History ({reviews.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Append-only log of all review decisions recorded for this proposal.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {reviews.length === 0 ? (
            <p className="text-xs text-text-muted">No review decisions recorded yet.</p>
          ) : (
            <div className="divide-y divide-border-subtle">
              {reviews.map((review) => (
                <div key={review.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <FixDecisionBadge decision={review.decision} />
                      <span className="font-mono text-[10px] text-text-muted">
                        Reviewer: {review.userId}
                      </span>
                    </div>
                    <span className="text-[11px] text-text-muted">
                      {formatRelativeDate(review.createdAt)}
                    </span>
                  </div>
                  {review.comment && (
                    <p className="text-text-secondary">{review.comment}</p>
                  )}
                  <p className="font-mono text-[10px] text-text-muted">
                    Patch hash reviewed: {review.patchHashReviewed}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
