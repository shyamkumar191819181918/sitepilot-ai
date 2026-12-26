import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { formatRelativeDate } from '@/lib/utils/cn';
import { FixStatusBadge, FixTypeBadge } from './fix-badges';
import type { FixProposalRecord, FixProposalStatus, InterfaceMode } from '@/types/domain';

export interface FixListViewProps {
  mode: InterfaceMode;
  proposals: FixProposalRecord[];
  statusFilter: FixProposalStatus | 'ALL';
  loading?: boolean;
  error?: string | null;
  unavailable?: boolean;
  onStatusFilterChange?: (status: FixProposalStatus | 'ALL') => void;
}

const FILTER_OPTIONS: Array<{ value: FixProposalStatus | 'ALL'; label: string }> = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'FAILED', label: 'Failed' },
];

export function FixListView({
  mode,
  proposals,
  statusFilter,
  loading = false,
  error = null,
  unavailable = false,
  onStatusFilterChange,
}: FixListViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">
            Fix Approval Centre
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Review proposed website fixes, inspect evidence and hashes, and record explicit
            approval decisions.
          </p>
        </div>
        <select
          aria-label="Filter proposals by status"
          value={statusFilter}
          onChange={(e) => onStatusFilterChange?.(e.target.value as FixProposalStatus | 'ALL')}
          className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-text-primary"
        >
          {FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <Alert variant="info" title="MVP Review & Approval Boundary">
        Approving a proposal records your review decision in the audit trail only. SitePilot AI
        does <strong>not</strong> automatically apply changes, connect to GitHub, or modify any
        external website in Stage 4.
      </Alert>

      {loading && (
        <div className="py-10 text-xs text-text-secondary">Loading fix proposals…</div>
      )}

      {!loading && unavailable && (
        <Alert variant="warning" title="Fix Approval Centre unavailable">
          {error ??
            'Saved fix proposals require configured Firebase Authentication and PostgreSQL persistence.'}
        </Alert>
      )}

      {!loading && !unavailable && error && (
        <Alert variant="error" title="Could not load fix proposals">
          {error}
        </Alert>
      )}

      {!loading && !unavailable && !error && proposals.length === 0 && (
        <EmptyState
          icon={ShieldCheck}
          title="No fix proposals yet"
          description="Open an audit report and click Create fix proposal on any finding to review a grounded recommendation or illustrative code snippet."
          action={
            <Link href="/dashboard/sites">
              <Button variant="secondary" size="sm">
                Browse websites
              </Button>
            </Link>
          }
        />
      )}

      {!loading && !unavailable && !error && proposals.length > 0 && (
        <div className="grid gap-3">
          {proposals.map((proposal) => (
            <Card key={proposal.id}>
              <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FixStatusBadge status={proposal.status} />
                    <FixTypeBadge
                      proposalType={proposal.proposalType}
                      isIllustrative={proposal.validation.isIllustrative}
                    />
                    {proposal.validation.usedRuleFallback && (
                      <Badge variant="warning">Rule-based fallback</Badge>
                    )}
                  </div>
                  <CardTitle className="text-sm">{proposal.validation.title}</CardTitle>
                  <CardDescription className="text-xs">
                    {proposal.validation.summary}
                  </CardDescription>
                </div>
                <Link href={`/dashboard/fixes/${encodeURIComponent(proposal.id)}`}>
                  <Button size="sm" variant="secondary">
                    Review
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Link>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-4 border-t border-border-subtle pt-3 text-[11px] text-text-muted">
                <span>Updated {formatRelativeDate(proposal.updatedAt)}</span>
                {mode === 'developer' && (
                  <>
                    <code className="font-mono text-[10px] text-blue-300">
                      {proposal.patchHash.slice(0, 23)}…
                    </code>
                    <span className="font-mono text-[10px]">Finding: {proposal.findingId}</span>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
