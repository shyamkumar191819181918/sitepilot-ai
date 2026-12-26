'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { SeverityBadge } from '@/components/brand/severity-badge';
import { DashboardModeContext } from '@/components/layout/dashboard-shell';
import { FindingExplanationPanel } from '@/features/ai/finding-explanation-panel';
import { FindingRecommendationsPanel } from '@/features/ai/finding-recommendations-panel';
import { CreateFixButton } from '@/features/fixes/create-fix-button';
import { useAuth } from '@/features/auth/auth-context';
import { formatRelativeDate } from '@/lib/utils/cn';
import type {
  AuditCategory,
  FindingRecord,
  ScanRecord,
  ScanResultRecord,
  Severity,
} from '@/types/domain';

interface ScanReportResponse {
  scan: ScanRecord;
  results: ScanResultRecord[];
  findings: FindingRecord[];
}

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  performance: 'Performance',
  seo: 'SEO',
  accessibility: 'Accessibility',
  'best-practices': 'Best Practices',
};

const ALL_CATEGORIES: AuditCategory[] = ['performance', 'seo', 'accessibility', 'best-practices'];
const ALL_SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'informational'];

export default function ScanReportPage() {
  const params = useParams<{ id: string }>();
  const scanId = params.id;
  const { mode } = React.useContext(DashboardModeContext);
  const { getIdToken } = useAuth();

  const [report, setReport] = React.useState<ScanReportResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [rescanning, setRescanning] = React.useState(false);
  const [rescanMessage, setRescanMessage] = React.useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = React.useState<AuditCategory | 'all'>('all');
  const [severityFilter, setSeverityFilter] = React.useState<Severity | 'all'>('all');

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getIdToken();
        const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error?.message ?? 'Unable to load scan report.');
          setReport(null);
          return;
        }
        setReport(data as ScanReportResponse);
      } catch {
        if (!cancelled) setError('Network error while loading scan report.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scanId, getIdToken]);

  async function handleRescan() {
    setRescanning(true);
    setRescanMessage(null);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}/rescan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Could not start a follow-up scan.');
        return;
      }
      setRescanMessage('Follow-up scan completed. Refresh or open the new scan record from your site history.');
    } catch {
      setError('Network error while requesting a follow-up scan.');
    } finally {
      setRescanning(false);
    }
  }

  if (loading) {
    return <div className="py-10 text-xs text-text-secondary">Loading audit report…</div>;
  }

  if (error && !report) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/sites">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to websites
          </Button>
        </Link>
        <Alert variant="warning" title="Report unavailable">
          {error}
        </Alert>
      </div>
    );
  }

  if (!report) return null;

  const { scan, results, findings } = report;
  const filteredFindings = findings.filter((f) => {
    if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
    if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
    return true;
  });

  const statusVariant =
    scan.status === 'completed'
      ? 'success'
      : scan.status === 'failed'
        ? 'danger'
        : 'warning';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5 min-w-0">
          <Link
            href={`/dashboard/sites/${encodeURIComponent(scan.siteId)}`}
            className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to website project
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">Audit Report</h1>
          <p className="truncate font-mono text-xs text-text-secondary">{scan.submittedUrl}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant={statusVariant}>{scan.status.toUpperCase()}</Badge>
            <Badge variant="outline">
              Profile: {scan.deviceProfile === 'mobile' ? 'Mobile' : 'Desktop'}
            </Badge>
            {scan.scannerVersion && (
              <Badge variant="outline">Lighthouse {scan.scannerVersion}</Badge>
            )}
            <span className="text-[11px] text-text-muted">
              {formatRelativeDate(scan.completedAt ?? scan.createdAt)}
            </span>
          </div>
        </div>
        <Button size="sm" variant="secondary" loading={rescanning} onClick={handleRescan}>
          <RefreshCw className="h-3.5 w-3.5" />
          Re-scan
        </Button>
      </div>

      {error && (
        <Alert variant="error" title="Action failed">
          {error}
        </Alert>
      )}
      {rescanMessage && <Alert variant="success">{rescanMessage}</Alert>}

      {scan.status === 'failed' && (
        <Alert variant="error" title={`Scan failed (${scan.failureCode ?? 'SCAN_FAILED'})`}>
          {scan.failureMessageSafe ??
            'The audit could not be completed. No partial or simulated scores are displayed.'}
        </Alert>
      )}

      {/* Category score cards — honest unavailable state when null */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {ALL_CATEGORIES.map((category) => {
          const result = results.find((r) => r.category === category);
          const score = result?.score ?? null;
          return (
            <Card key={category}>
              <CardContent className="pt-5 space-y-1">
                <p className="text-xs font-medium text-text-secondary">
                  {CATEGORY_LABELS[category]}
                </p>
                <p className="font-mono text-2xl font-semibold text-text-primary">
                  {score !== null ? `${score}` : 'Unavailable'}
                </p>
                <p className="text-[10px] text-text-muted">
                  {result
                    ? `${result.scoreSource} · ${result.scoreMode}`
                    : 'Not returned by engine'}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Limitations disclosure */}
      <Alert variant="info" title="Measurement & Accessibility Limitations">
        <span className="flex items-start gap-1.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Automated accessibility checks detect only a subset of barriers and do not establish legal
          compliance. Lab diagnostics (including TBT) do not replace real-user field metrics (INP).
        </span>
      </Alert>

      {/* Findings with filters */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Findings ({filteredFindings.length})</CardTitle>
            <CardDescription>
              Ordered by transparent rule-based priority. Mode switching changes presentation only.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as AuditCategory | 'all')}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-text-primary"
            >
              <option value="all">All categories</option>
              {ALL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as Severity | 'all')}
              className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-text-primary"
            >
              <option value="all">All severities</option>
              {ALL_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent>
          {filteredFindings.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No matching findings"
              description="No findings match the current filters or this scan did not report actionable issues."
            />
          ) : (
            <div className="divide-y divide-border-subtle">
              {filteredFindings.map((finding) => (
                <article key={finding.id} className="space-y-2.5 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={finding.severity} />
                        <span className="text-[11px] text-text-muted">
                          {CATEGORY_LABELS[finding.category]}
                        </span>
                        <span className="font-mono text-[10px] text-text-muted">
                          Priority {finding.priority}
                        </span>
                        {mode === 'developer' && (
                          <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-blue-300">
                            {finding.ruleId}
                          </code>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-text-primary">{finding.title}</h3>
                    </div>
                    <span className="text-[11px] text-text-muted">{finding.sourceEngine}</span>
                  </div>

                  <p className="text-xs leading-relaxed text-text-secondary">
                    {finding.description}
                  </p>

                  {mode === 'developer' && (
                    <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                      {finding.affectedElement && (
                        <div className="rounded border border-border-subtle bg-canvas/70 px-3 py-2">
                          <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                            Affected Element
                          </span>
                          <code className="mt-0.5 block break-all font-mono text-text-primary">
                            {finding.affectedElement}
                          </code>
                        </div>
                      )}
                      <div className="rounded border border-border-subtle bg-canvas/70 px-3 py-2">
                        <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                          Priority Basis
                        </span>
                        <span className="mt-0.5 block text-text-secondary">
                          {finding.priorityReason}
                        </span>
                      </div>
                    </div>
                  )}

                  {finding.recommendedAction && (
                    <p className="text-xs text-teal-300/90">
                      <strong className="font-medium text-teal-200">Next step:</strong>{' '}
                      {finding.recommendedAction}
                    </p>
                  )}

                  {finding.documentationUrl && (
                    <a
                      href={finding.documentationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                    >
                      Reference documentation
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}

                  <div className="space-y-2 pt-1">
                    <FindingExplanationPanel
                      findingId={finding.id}
                      mode={mode}
                      documentationUrl={finding.documentationUrl}
                    />
                    <FindingRecommendationsPanel findingId={finding.id} mode={mode} />
                    <CreateFixButton findingId={finding.id} mode={mode} />
                  </div>
                </article>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
