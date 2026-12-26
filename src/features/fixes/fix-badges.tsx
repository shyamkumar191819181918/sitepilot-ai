import * as React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileCode2,
  GitPullRequest,
  History,
  RotateCcw,
  ShieldX,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { FixProposalStatus, FixProposalType, FixReviewDecision } from '@/types/domain';

const STATUS_META: Record<
  FixProposalStatus,
  { label: string; variant: 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'outline'; icon: React.ComponentType<{ className?: string }> }
> = {
  DRAFT: { label: 'Draft', variant: 'outline', icon: Clock },
  PENDING_APPROVAL: { label: 'Pending Approval', variant: 'warning', icon: Clock },
  APPROVED: { label: 'Approved', variant: 'success', icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', variant: 'danger', icon: XCircle },
  SUBMITTED_FOR_REVIEW: { label: 'Submitted (PR)', variant: 'accent', icon: GitPullRequest },
  CLOSED: { label: 'Closed', variant: 'default', icon: History },
  FAILED: { label: 'Failed', variant: 'danger', icon: AlertCircle },
};

export function FixStatusBadge({ status }: { status: FixProposalStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

const DECISION_META: Record<
  FixReviewDecision,
  { label: string; variant: 'success' | 'danger' | 'warning' | 'accent'; icon: React.ComponentType<{ className?: string }> }
> = {
  APPROVED: { label: 'Approved', variant: 'success', icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', variant: 'danger', icon: XCircle },
  REVOKED: { label: 'Approval Revoked', variant: 'warning', icon: ShieldX },
  REOPENED: { label: 'Reopened for Review', variant: 'accent', icon: RotateCcw },
};

export function FixDecisionBadge({ decision }: { decision: FixReviewDecision }) {
  const meta = DECISION_META[decision];
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

export function FixTypeBadge({
  proposalType,
  isIllustrative,
}: {
  proposalType: FixProposalType;
  isIllustrative: boolean;
}) {
  if (proposalType === 'code_snippet') {
    return (
      <Badge variant="accent">
        <FileCode2 className="h-3 w-3" aria-hidden="true" />
        {isIllustrative ? 'Illustrative Code Snippet' : 'Code Snippet'}
      </Badge>
    );
  }
  if (proposalType === 'repository_patch') {
    return <Badge variant="outline">Repository Patch (V1.1)</Badge>;
  }
  return <Badge variant="outline">Recommendation Only</Badge>;
}
