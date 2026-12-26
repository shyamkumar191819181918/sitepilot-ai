'use client';

import * as React from 'react';
import {
  AlertTriangle,
  Code2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert } from '@/components/ui/alert';
import { useAuth } from '@/features/auth/auth-context';
import type { AIExplanationRecord, InterfaceMode } from '@/types/domain';

export interface ExplainApiResponse {
  explanation: AIExplanationRecord;
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  cached: boolean;
  warnings: string[];
  usage: {
    usedToday: number;
    limitPerDay: number;
    remainingToday: number;
  };
}

export interface FindingExplanationViewProps {
  mode: InterfaceMode;
  data: ExplainApiResponse | null;
  loading?: boolean;
  error?: string | null;
  unavailable?: boolean;
  documentationUrl?: string | null;
  onRequest?: (forceRefresh: boolean) => void;
}

export function FindingExplanationView({
  mode,
  data,
  loading = false,
  error = null,
  unavailable = false,
  documentationUrl = null,
  onRequest,
}: FindingExplanationViewProps) {
  const explanation = data?.explanation ?? null;
  const output = explanation?.output ?? null;

  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        {!explanation ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => onRequest?.(false)}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? 'Explaining…' : 'Explain finding'}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={loading}
            onClick={() => onRequest?.(true)}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? 'Refreshing…' : 'Refresh explanation'}
          </Button>
        )}

        {data?.usage && (
          <span className="text-[11px] text-text-muted">
            AI quota today: {data.usage.remainingToday}/{data.usage.limitPerDay} remaining
          </span>
        )}
      </div>

      {unavailable && (
        <Alert variant="warning" title="Explanation service unavailable">
          {error ??
            'AI explanations require configured server authentication and PostgreSQL persistence.'}
        </Alert>
      )}

      {!unavailable && error && (
        <Alert variant="error" title="Could not load explanation">
          {error}
        </Alert>
      )}

      {explanation && output && (
        <div className="space-y-3 rounded-lg border border-border-subtle bg-canvas/70 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {data?.usedRuleFallback || explanation.status === 'fallback' ? (
              <Badge variant="warning">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Rule-based fallback
              </Badge>
            ) : (
              <Badge variant="accent">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                AI explanation ({explanation.provider}
                {explanation.model ? ` · ${explanation.model}` : ''})
              </Badge>
            )}
            <Badge variant="outline">Confidence: {output.confidence}</Badge>
            <Badge variant="outline">
              {mode === 'developer' ? 'Developer Mode' : 'Simple Mode'}
            </Badge>
            {data?.cached && <Badge variant="default">Cached</Badge>}
            {data?.fallbackReason && (
              <span className="font-mono text-[10px] text-text-muted">
                Reason: {data.fallbackReason}
              </span>
            )}
          </div>

          {data?.warnings && data.warnings.length > 0 && (
            <Alert variant="warning" title="Notes">
              <ul className="list-disc space-y-1 pl-4">
                {data.warnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="space-y-1">
            <p className="text-xs font-semibold text-text-primary">{output.summary}</p>
            <p className="text-xs leading-relaxed text-text-secondary">
              {output.plain_language_explanation}
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Why it matters
            </p>
            <p className="text-xs leading-relaxed text-text-secondary">{output.impact}</p>
          </div>

          {mode === 'developer' && (
            <div className="space-y-1 rounded border border-border-subtle bg-surface/60 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                Technical explanation
              </p>
              <p className="text-xs leading-relaxed text-text-secondary">
                {output.technical_explanation}
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Recommended steps
            </p>
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-text-secondary">
              {output.recommended_steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          {documentationUrl && (
            <a
              href={documentationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
            >
              Reference documentation
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}

          {mode === 'developer' && output.code_example && (
            <div className="space-y-2 rounded border border-amber-500/25 bg-surface/80 p-3">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-amber-200">
                <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                Illustrative code suggestion (not applied)
              </div>
              <p className="flex items-start gap-1.5 text-[11px] text-text-muted">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
                Review, adapt, and test before deploying. SitePilot AI does not automatically apply
                code changes or modify external websites.
              </p>
              <pre className="overflow-x-auto rounded bg-canvas p-3 font-mono text-[11px] leading-relaxed text-text-primary">
                <code>{output.code_example}</code>
              </pre>
            </div>
          )}

          {(output.assumptions.length > 0 || output.limitations.length > 0) && (
            <div className="grid gap-3 border-t border-border-subtle pt-3 text-[11px] sm:grid-cols-2">
              {output.assumptions.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-text-secondary">Assumptions</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-text-muted">
                    {output.assumptions.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {output.limitations.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-text-secondary">Limitations</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-text-muted">
                    {output.limitations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface FindingExplanationPanelProps {
  findingId: string;
  mode: InterfaceMode;
  documentationUrl?: string | null;
}

export function FindingExplanationPanel({
  findingId,
  mode,
  documentationUrl = null,
}: FindingExplanationPanelProps) {
  const { getIdToken } = useAuth();
  const [data, setData] = React.useState<ExplainApiResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);

  async function requestExplanation(forceRefresh: boolean) {
    setLoading(true);
    setError(null);
    setUnavailable(false);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/findings/${encodeURIComponent(findingId)}/explain`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ mode, forceRefresh }),
      });

      const payload = await res.json();
      if (!res.ok) {
        setUnavailable(res.status === 503);
        setError(
          payload?.error?.message ?? 'Unable to load an explanation for this finding right now.'
        );
        return;
      }

      setData(payload as ExplainApiResponse);
    } catch {
      setError('Network error while requesting an explanation for this finding.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <FindingExplanationView
      mode={mode}
      data={data}
      loading={loading}
      error={error}
      unavailable={unavailable}
      documentationUrl={documentationUrl}
      onRequest={requestExplanation}
    />
  );
}
