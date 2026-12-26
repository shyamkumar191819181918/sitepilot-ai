'use client';

import * as React from 'react';
import { CheckCircle2, Clock, KeyRound, LogOut, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { useAuth } from '@/features/auth/auth-context';
import { formatFirebaseAuthError, requestPasswordReset } from '@/lib/firebase/client';
import type { ServiceHealthItem } from '@/types/domain';

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const [services, setServices] = React.useState<ServiceHealthItem[]>([]);
  const [limits, setLimits] = React.useState({
    maxScansPerUserPerDay: 3,
    maxAiRequestsPerUserPerDay: 10,
  });
  const [resetMessage, setResetMessage] = React.useState<string | null>(null);
  const [resetError, setResetError] = React.useState<string | null>(null);
  const [sendingReset, setSendingReset] = React.useState(false);

  React.useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.services)) setServices(data.services);
        if (data.limits) setLimits(data.limits);
      })
      .catch(() => {
        setServices([]);
      });
  }, []);

  async function handlePasswordReset() {
    if (!user?.email) return;
    setSendingReset(true);
    setResetMessage(null);
    setResetError(null);
    try {
      await requestPasswordReset(user.email);
      setResetMessage(`Password reset instructions requested for ${user.email}.`);
    } catch (err) {
      setResetError(formatFirebaseAuthError(err));
    } finally {
      setSendingReset(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-text-primary">Settings</h1>
        <p className="mt-1 text-xs text-text-secondary">
          Manage your profile, authentication security, fair-use limits, and service readiness.
        </p>
      </div>

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Identity sourced from your Firebase Authentication session.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-xs sm:grid-cols-2">
          <div>
            <p className="text-text-muted">Display name</p>
            <p className="mt-1 font-medium text-text-primary">{user?.displayName || 'Not set'}</p>
          </div>
          <div>
            <p className="text-text-muted">Email address</p>
            <p className="mt-1 font-mono text-text-primary">{user?.email || 'Not available'}</p>
          </div>
          <div>
            <p className="text-text-muted">Email verification</p>
            <p className="mt-1">
              {user?.emailVerified ? (
                <Badge variant="success">Verified</Badge>
              ) : (
                <Badge variant="warning">Pending verification</Badge>
              )}
            </p>
          </div>
          <div>
            <p className="text-text-muted">Sign-in providers</p>
            <p className="mt-1 flex flex-wrap gap-1.5">
              {(user?.providerData ?? []).map((p) => (
                <Badge key={p.providerId} variant="outline">
                  {p.providerId}
                </Badge>
              ))}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Account & Security */}
      <Card>
        <CardHeader>
          <CardTitle>Account &amp; Security</CardTitle>
          <CardDescription>
            Password recovery and session controls handled through Firebase Authentication.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {resetMessage && <Alert variant="success">{resetMessage}</Alert>}
          {resetError && <Alert variant="error">{resetError}</Alert>}
          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              size="sm"
              loading={sendingReset}
              disabled={!user?.email}
              onClick={handlePasswordReset}
            >
              <KeyRound className="h-3.5 w-3.5" />
              Send password reset email
            </Button>
            <Button variant="outline" size="sm" onClick={() => logout()}>
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Connected Services */}
      <Card>
        <CardHeader>
          <CardTitle>Connected Services Status</CardTitle>
          <CardDescription>
            Live configuration check from <code className="font-mono">/api/health</code>. No secrets
            are returned or exposed to the browser.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border-subtle">
          {services.length === 0 ? (
            <p className="py-2 text-xs text-text-muted">Service status unavailable.</p>
          ) : (
            services.map((svc) => (
              <div
                key={svc.id}
                className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-text-primary">{svc.label}</span>
                    <Badge variant="outline">{svc.stage}</Badge>
                  </div>
                  <p className="text-[11px] leading-relaxed text-text-secondary">{svc.detail}</p>
                </div>
                {svc.configured ? (
                  <Badge variant="success" className="shrink-0">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Configured
                  </Badge>
                ) : (
                  <Badge variant="warning" className="shrink-0">
                    <XCircle className="h-3 w-3" aria-hidden="true" />
                    Not configured
                  </Badge>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Fair-use limits */}
      <Card>
        <CardHeader>
          <CardTitle>Fair-Use Operational Limits</CardTitle>
          <CardDescription>
            SitePilot AI is free with no paid plans. Conservative adjustable limits protect shared
            service capacity.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-xs sm:grid-cols-2">
          <div className="rounded-lg border border-border-subtle bg-canvas/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-text-secondary">
              <Clock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Daily scans per account
            </div>
            <p className="font-mono text-lg font-semibold text-text-primary">
              {limits.maxScansPerUserPerDay} / day
            </p>
          </div>
          <div className="rounded-lg border border-border-subtle bg-canvas/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-text-secondary">
              <Clock className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
              Daily AI explanation requests
            </div>
            <p className="font-mono text-lg font-semibold text-text-primary">
              {limits.maxAiRequestsPerUserPerDay} / day
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Account deletion */}
      <Card className="border-rose-500/25">
        <CardHeader>
          <CardTitle className="text-rose-200">Account Deletion</CardTitle>
          <CardDescription>
            Permanent deletion of your account and relational audit history will be wired once
            PostgreSQL / Firebase SQL Connect is connected.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="danger" size="sm" disabled>
            <Trash2 className="h-3.5 w-3.5" />
            Delete account (pending database setup)
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
