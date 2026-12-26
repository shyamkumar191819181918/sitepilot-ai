'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Globe, Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuth } from '@/features/auth/auth-context';
import { createSiteSchema } from '@/lib/validation/schemas';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';
import type { SiteRecord } from '@/types/domain';

function SitesContent() {
  const searchParams = useSearchParams();
  const { getIdToken } = useAuth();
  const initialUrl = searchParams.get('url') ?? '';

  const [name, setName] = React.useState('');
  const [url, setUrl] = React.useState(initialUrl);
  const [sites, setSites] = React.useState<SiteRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [formSuccess, setFormSuccess] = React.useState<string | null>(null);

  const fetchSites = React.useCallback(async () => {
    const token = await getIdToken();
    const res = await fetch('/api/sites', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const data = await res.json();
    return { ok: res.ok, data };
  }, [getIdToken]);

  const loadSites = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { ok, data } = await fetchSites();
      if (!ok) {
        setLoadError(data?.error?.message ?? 'Unable to load website projects.');
        setSites([]);
        return;
      }
      setSites(Array.isArray(data.sites) ? data.sites : []);
    } catch {
      setLoadError('Network error while contacting /api/sites.');
    } finally {
      setLoading(false);
    }
  }, [fetchSites]);

  React.useEffect(() => {
    let cancelled = false;
    fetchSites()
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) {
          setLoadError(data?.error?.message ?? 'Unable to load website projects.');
          setSites([]);
          return;
        }
        setSites(Array.isArray(data.sites) ? data.sites : []);
      })
      .catch(() => {
        if (!cancelled) setLoadError('Network error while contacting /api/sites.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchSites]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const parsed = createSiteSchema.safeParse({ name, url });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Please check your website details.');
      return;
    }

    const urlCheck = validatePublicWebsiteUrl(parsed.data.url);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      setFormError(urlCheck.errorMessage ?? 'Invalid public URL.');
      return;
    }

    setSubmitting(true);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/sites', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ name: parsed.data.name, url: urlCheck.normalizedUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(
          data?.error?.message ?? 'Could not save website project. Check database configuration.'
        );
        return;
      }
      setFormSuccess(`Added "${data.site.name}" (${data.site.canonicalUrl}).`);
      setName('');
      setUrl('');
      await loadSites();
    } catch {
      setFormError('Network error while saving website project.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">Websites</h1>
          <p className="mt-1 text-xs text-text-secondary">
            Register public websites you want to audit and track. Projects are persisted in
            PostgreSQL (via Firebase SQL Connect).
          </p>
        </div>
        <Badge variant="outline">Relational PostgreSQL</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add a website project</CardTitle>
          <CardDescription>
            URLs are validated against SSRF safety rules before saving. Scanning activates in Stage
            2.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {formError && (
              <Alert variant="error" title="Could not add website">
                {formError}
              </Alert>
            )}
            {formSuccess && (
              <Alert variant="success" title="Website saved">
                {formSuccess}
              </Alert>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="site-name">Project name</Label>
                <Input
                  id="site-name"
                  placeholder="My Business Website"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={submitting}
                />
              </div>
              <div>
                <Label htmlFor="site-url">Public URL</Label>
                <Input
                  id="site-url"
                  type="url"
                  placeholder="https://example.com"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-1.5 text-[11px] text-text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-teal-400 shrink-0" aria-hidden="true" />
                Blocks localhost, private IP ranges, metadata hosts, and non-web schemes.
              </p>
              <Button type="submit" size="sm" loading={submitting}>
                <Plus className="h-3.5 w-3.5" />
                Save website
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-text-primary">Saved website projects</h2>

        {loadError && (
          <Alert variant="warning" title="Database not connected yet">
            {loadError}
          </Alert>
        )}

        {loading ? (
          <Card>
            <CardContent className="py-10 text-center text-xs text-text-secondary">
              Loading website projects…
            </CardContent>
          </Card>
        ) : sites.length === 0 ? (
          <EmptyState
            icon={Globe}
            title="No website projects loaded"
            description="Once Firebase SQL Connect with PostgreSQL is provisioned and connected, your registered websites and scan histories will appear here."
          />
        ) : (
          <div className="grid gap-3">
            {sites.map((site) => (
              <Card key={site.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-semibold text-text-primary">{site.name}</p>
                    <p className="truncate font-mono text-xs text-text-secondary">
                      {site.canonicalUrl}
                    </p>
                  </div>
                  <Link
                    href={`/dashboard/sites/${encodeURIComponent(site.id)}`}
                    className="inline-flex items-center rounded-lg border border-border-subtle bg-surface-elevated px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-hover"
                  >
                    Manage scans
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

export default function SitesPage() {
  return (
    <React.Suspense
      fallback={<div className="py-10 text-xs text-text-secondary">Loading websites…</div>}
    >
      <SitesContent />
    </React.Suspense>
  );
}
