'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { useAuth } from '@/features/auth/auth-context';
import type { InterfaceMode } from '@/types/domain';

export function CreateFixButton({
  findingId,
  mode,
}: {
  findingId: string;
  mode: InterfaceMode;
}) {
  const router = useRouter();
  const { getIdToken } = useAuth();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);

  async function handleCreate() {
    setLoading(true);
    setError(null);
    setUnavailable(false);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/findings/${encodeURIComponent(findingId)}/fix`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ mode }),
      });

      const payload = await res.json();
      if (!res.ok) {
        setUnavailable(res.status === 503);
        setError(payload?.error?.message ?? 'Could not create fix proposal.');
        return;
      }

      const proposalId = payload?.proposal?.id;
      if (typeof proposalId === 'string' && proposalId) {
        router.push(`/dashboard/fixes/${encodeURIComponent(proposalId)}`);
      }
    } catch {
      setError('Network error while creating fix proposal.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2 pt-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        loading={loading}
        onClick={handleCreate}
      >
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        {loading ? 'Creating proposal…' : 'Create fix proposal'}
      </Button>
      {error && (
        <Alert
          variant={unavailable ? 'warning' : 'error'}
          title={unavailable ? 'Fix Approval Centre unavailable' : 'Could not create proposal'}
        >
          {error}
        </Alert>
      )}
    </div>
  );
}
