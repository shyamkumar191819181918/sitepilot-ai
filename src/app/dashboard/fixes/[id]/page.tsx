'use client';

import * as React from 'react';
import { useParams } from 'next/navigation';
import { DashboardModeContext } from '@/components/layout/dashboard-shell';
import { FixDetailView } from '@/features/fixes/fix-detail-view';
import { useAuth } from '@/features/auth/auth-context';
import type { FixProposalBundle } from '@/types/domain';

export default function FixProposalDetailPage() {
  const params = useParams<{ id: string }>();
  const proposalId = params.id;
  const { mode } = React.useContext(DashboardModeContext);
  const { getIdToken } = useAuth();

  const [bundle, setBundle] = React.useState<FixProposalBundle | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);
  const [conflictMessage, setConflictMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const [comment, setComment] = React.useState('');
  const [confirmChecked, setConfirmChecked] = React.useState(false);

  const loadBundle = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setUnavailable(false);
    setConflictMessage(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/fixes/${encodeURIComponent(proposalId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (!res.ok) {
        setUnavailable(res.status === 503);
        setError(data?.error?.message ?? 'Unable to load fix proposal.');
        setBundle(null);
        return;
      }
      setBundle(data as FixProposalBundle);
    } catch {
      setError('Network error while loading fix proposal.');
    } finally {
      setLoading(false);
    }
  }, [proposalId, getIdToken]);

  React.useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  async function submitDecision(
    endpoint: 'approve' | 'reject' | 'reopen',
    body: Record<string, unknown>,
    successText: string
  ) {
    if (!bundle) return;
    setSubmitting(true);
    setError(null);
    setConflictMessage(null);
    setSuccessMessage(null);

    try {
      const token = await getIdToken();
      const res = await fetch(`/api/fixes/${encodeURIComponent(proposalId)}/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          expectedPatchHash: bundle.proposal.patchHash,
          expectedVersion: bundle.proposal.version,
          ...body,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          setConflictMessage(
            data?.error?.message ??
              'This proposal changed or was already reviewed. Reload the latest version.'
          );
        } else if (res.status === 503) {
          setUnavailable(true);
          setError(data?.error?.message ?? 'Fix Approval Centre is unavailable.');
        } else {
          setError(data?.error?.message ?? 'Unable to record review decision.');
        }
        return;
      }

      setBundle((prev) =>
        prev
          ? {
              ...prev,
              proposal: data.proposal,
              reviews: [...prev.reviews, data.review],
            }
          : prev
      );
      setComment('');
      setConfirmChecked(false);
      setSuccessMessage(successText);
    } catch {
      setError('Network error while submitting review decision.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FixDetailView
      mode={mode}
      bundle={bundle}
      loading={loading}
      error={error}
      unavailable={unavailable}
      conflictMessage={conflictMessage}
      submitting={submitting}
      successMessage={successMessage}
      comment={comment}
      confirmChecked={confirmChecked}
      onCommentChange={setComment}
      onConfirmCheckedChange={setConfirmChecked}
      onApprove={() =>
        void submitDecision(
          'approve',
          { comment: comment.trim() || undefined },
          'Approval recorded. No external website was modified.'
        )
      }
      onReject={(revoke) =>
        void submitDecision(
          'reject',
          {
            comment: comment.trim() || undefined,
            revoke,
            confirmed: revoke ? confirmChecked : false,
          },
          revoke
            ? 'Approval revoked and recorded immutably in the review history.'
            : 'Proposal rejected and recorded in the review history.'
        )
      }
      onReopen={() =>
        void submitDecision(
          'reopen',
          { comment: comment.trim(), confirmed: confirmChecked },
          'Proposal reopened for review. Original patch hash and prior history were preserved.'
        )
      }
      onReload={() => void loadBundle()}
    />
  );
}
