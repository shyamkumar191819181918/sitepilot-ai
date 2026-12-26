'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Activity, ArrowLeft, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuth } from '@/features/auth/auth-context';
import { formatRelativeDate } from '@/lib/utils/cn';
import type { ScanRecord, SiteRecord } from '@/types/domain';
import type { ScanDeviceSelection } from '@/lib/scanner/types';

export default function SiteDetailPage() {
  const params = useParams<{ id: string }>();
  const siteId = params.id;
  const { getIdToken } = useAuth();

  const [site, setSite] = React.useState<SiteRecord | null>(null);
  const [scans, setScans] = React.useState<ScanRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [profile, setProfile] = React.useState<ScanDeviceSelection>('mobile');
  const [scanning, setScanning] = React.useState(false);
  const [scanNotice, setScanNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getIdToken();
        const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/scans`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error?.message ?? 'Unable to load website project.');
          return;
        }
        setSite(data.site ?? null);
        setScans(Array.isArray(data.scans) ? data.scans : []);
      } catch {
        if (!cancelled) setError('Network error while loading website project.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [siteId, getIdToken]);

  async function handleRunScan() {
    if (!site) return;
    setScanning(true);
    setScanNotice(null);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/scans', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          siteId: site.id,
          url: site.canonicalUrl,
          deviceProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Could not run website scan.');
        return;
      }
      setScanNotice(`Scan finished for profile "${profile}". Refresh to inspect updated history.`);
    } catch {
      setError('Network error while starting scan.');
    } finally {
      setScanning(false);
    }
  }

  if (loading) {
    return <div className="py-10 text-xs text-text-secondary">Loading website project…</div>;
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          href="/dashboard/sites"
          className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to websites
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-text-primary">
          {site?.name ?? 'Website Project'}
        </h1>
        {site?.canonicalUrl && (
          <p className="font-mono text-xs text-text-secondary">{site.canonicalUrl}</p>
        )}
      </div>

      {error && (
        <Alert variant="warning" title="Project or scan unavailable">
          {error}
        </Alert>
      )}
      {scanNotice && <Alert variant="success">{scanNotice}</Alert>}

      {site && (
        <Card>
          <CardHeader>
            <CardTitle>Run a PageSpeed Insights scan</CardTitle>
            <CardDescription>
              Each profile counts toward your daily fair-use allowance. URLs pass SSRF DNS checks
              before execution.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Device profile"
              value={profile}
              onChange={(e) => setProfile(e.target.value as ScanDeviceSelection)}
              className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-text-primary"
            >
              <option value="mobile">Mobile only (1 scan credit)</option>
              <option value="desktop">Desktop only (1 scan credit)</option>
              <option value="both">Mobile &amp; Desktop (2 scan credits)</option>
            </select>
            <Button size="sm" loading={scanning} onClick={handleRunScan}>
              <Play className="h-3.5 w-3.5" />
              Run scan
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-text-primary">Scan history</h2>
        {scans.length === 0 ? (
          <EmptyState
            icon={Activity}
            title="No scans recorded yet"
            description="Completed and failed audit runs for this website will appear here once PostgreSQL / Firebase SQL Connect is connected."
          />
        ) : (
          <div className="grid gap-3">
            {scans.map((scan) => (
              <Card key={scan.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          scan.status === 'completed'
                            ? 'success'
                            : scan.status === 'failed'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {scan.status}
                      </Badge>
                      <Badge variant="outline">{scan.deviceProfile}</Badge>
                    </div>
                    <p className="text-[11px] text-text-muted">
                      {formatRelativeDate(scan.completedAt ?? scan.createdAt)}
                    </p>
                  </div>
                  <Link href={`/dashboard/scans/${encodeURIComponent(scan.id)}`}>
                    <Button size="sm" variant="secondary">
                      Open report
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
