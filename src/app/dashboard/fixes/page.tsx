'use client';

import * as React from 'react';
import { DashboardModeContext } from '@/components/layout/dashboard-shell';
import { FixListView } from '@/features/fixes/fix-list-view';
import { useAuth } from '@/features/auth/auth-context';
import type { FixProposalRecord, FixProposalStatus } from '@/types/domain';

export default function FixesListPage() {
  const { mode } = React.useContext(DashboardModeContext);
  const { getIdToken } = useAuth();
  const [proposals, setProposals] = React.useState<FixProposalRecord[]>([]);
  const [statusFilter, setStatusFilter] = React.useState<FixProposalStatus | 'ALL'>('ALL');
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUnavailable(false);

    (async () => {
      try {
        const token = await getIdToken();
        const query =
          statusFilter === 'ALL' ? '' : `?status=${encodeURIComponent(statusFilter)}`;
        const res = await fetch(`/api/fixes${query}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setUnavailable(res.status === 503);
          setError(data?.error?.message ?? 'Unable to load fix proposals.');
          setProposals([]);
          return;
        }
        setProposals(Array.isArray(data.proposals) ? data.proposals : []);
      } catch {
        if (!cancelled) setError('Network error while loading fix proposals.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [statusFilter, getIdToken]);

  return (
    <FixListView
      mode={mode}
      proposals={proposals}
      statusFilter={statusFilter}
      loading={loading}
      error={error}
      unavailable={unavailable}
      onStatusFilterChange={setStatusFilter}
    />
  );
}
