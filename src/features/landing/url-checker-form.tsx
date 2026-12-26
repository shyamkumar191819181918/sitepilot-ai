'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Globe, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

export function UrlCheckerForm() {
  const router = useRouter();
  const [url, setUrl] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [validatedUrl, setValidatedUrl] = React.useState<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validatePublicWebsiteUrl(url);
    if (!result.valid || !result.normalizedUrl) {
      setError(result.errorMessage ?? 'Please enter a valid public website URL.');
      setValidatedUrl(null);
      return;
    }

    setError(null);
    setValidatedUrl(result.normalizedUrl);
    router.push(`/signup?url=${encodeURIComponent(result.normalizedUrl)}`);
  }

  return (
    <form onSubmit={handleSubmit} className="w-full max-w-2xl space-y-3" noValidate>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <Globe
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
          />
          <Input
            type="url"
            name="websiteUrl"
            aria-label="Public website URL"
            placeholder="https://example.com"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            error={error}
            className="h-12 pl-10 text-sm"
          />
        </div>
        <Button type="submit" size="lg" className="h-12 shrink-0 px-6">
          Validate &amp; Continue
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      {error && (
        <Alert variant="error" title="URL blocked by safety validation">
          {error}
        </Alert>
      )}

      {validatedUrl && (
        <Alert variant="success" title="Public URL passed syntax safety check">
          Continuing to account registration for <span className="font-mono">{validatedUrl}</span>.
          Live PageSpeed Insights scanning activates in Stage 2.
        </Alert>
      )}

      <p className="flex items-center gap-1.5 text-[11px] text-text-muted">
        <ShieldCheck className="h-3.5 w-3.5 text-teal-400 shrink-0" aria-hidden="true" />
        Public HTTP/HTTPS websites only. Local, private, internal, and metadata addresses are automatically rejected.
      </p>
    </form>
  );
}
