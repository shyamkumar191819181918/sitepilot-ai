'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Clock,
  Globe,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Alert } from '@/components/ui/alert';
import { DashboardModeContext } from '@/components/layout/dashboard-shell';

interface HealthPayload {
  limits?: {
    maxScansPerUserPerDay: number;
    maxAiRequestsPerUserPerDay: number;
  };
}

export default function DashboardOverviewPage() {
  const { mode } = React.useContext(DashboardModeContext);
  const [limits, setLimits] = React.useState({
    maxScansPerUserPerDay: 3,
    maxAiRequestsPerUserPerDay: 10,
  });

  React.useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthPayload) => {
        if (data.limits) setLimits(data.limits);
      })
      .catch(() => {
        // Keep conservative default display values if health endpoint cannot be reached
      });
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">Overview</h1>
          <p className="mt-1 text-xs text-text-secondary">
            {mode === 'simple'
              ? 'Monitor your websites, recent checks, and the most important next actions.'
              : 'Normalised scan summary, fair-use quotas, and subsystem stage status.'}
          </p>
        </div>
        <Link href="/dashboard/sites">
          <Button size="sm">
            Manage websites
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </div>

      <Alert variant="info" title="Stage 1 Foundation Active">
        Live website scanning (Stage 2), external AI explanations (Stage 3), and the Fix Approval
        Centre (Stage 4) are not yet enabled. No placeholder metrics are displayed as real audit
        data.
      </Alert>

      {/* Honest summary metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5 space-y-1">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>Websites</span>
              <Globe className="h-4 w-4 text-blue-400" aria-hidden="true" />
            </div>
            <p className="font-mono text-2xl font-semibold text-text-primary">—</p>
            <p className="text-[11px] text-text-muted">Requires PostgreSQL connection</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5 space-y-1">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>Scans completed</span>
              <Activity className="h-4 w-4 text-teal-400" aria-hidden="true" />
            </div>
            <p className="font-mono text-2xl font-semibold text-text-primary">—</p>
            <p className="text-[11px] text-text-muted">Scanner activates in Stage 2</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5 space-y-1">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>Daily scan allowance</span>
              <Clock className="h-4 w-4 text-amber-400" aria-hidden="true" />
            </div>
            <p className="font-mono text-2xl font-semibold text-text-primary">
              0 / {limits.maxScansPerUserPerDay}
            </p>
            <p className="text-[11px] text-text-muted">Configured fair-use limit</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5 space-y-1">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>Daily AI allowance</span>
              <Sparkles className="h-4 w-4 text-blue-300" aria-hidden="true" />
            </div>
            <p className="font-mono text-2xl font-semibold text-text-primary">
              0 / {limits.maxAiRequestsPerUserPerDay}
            </p>
            <p className="text-[11px] text-text-muted">Configured fair-use limit</p>
          </CardContent>
        </Card>
      </div>

      {/* Category score availability grid */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Latest Audit Category Scores</CardTitle>
            <CardDescription>
              Scores are displayed only when returned by a real scan engine. Unavailable categories
              appear as unavailable rather than zero.
            </CardDescription>
          </div>
          <Badge variant="outline">Stage 2</Badge>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {['Performance', 'SEO', 'Accessibility', 'Best Practices'].map((label) => (
              <div
                key={label}
                className="rounded-lg border border-border-subtle bg-canvas/60 p-4 space-y-1"
              >
                <p className="text-xs font-medium text-text-secondary">{label}</p>
                <p className="font-mono text-xl font-semibold text-text-muted">N/A</p>
                <p className="text-[10px] text-text-muted">No scan recorded</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <EmptyState
          icon={Activity}
          title="No scans recorded yet"
          description="Once PostgreSQL / Firebase SQL Connect and the Stage 2 PageSpeed Insights scanner are enabled, your completed audit reports and history will appear here."
          action={
            <Link href="/dashboard/sites">
              <Button variant="secondary" size="sm">
                Go to Websites
              </Button>
            </Link>
          }
        />

        <EmptyState
          icon={ShieldAlert}
          title="No urgent findings"
          description="Findings are prioritised transparently from real scanner evidence. Nothing is fabricated or marked resolved without a follow-up verification scan."
          action={
            <Link href="/dashboard/settings">
              <Button variant="secondary" size="sm">
                Check setup status
              </Button>
            </Link>
          }
        />
      </div>
    </div>
  );
}
