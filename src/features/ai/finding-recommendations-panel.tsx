'use client';

import * as React from 'react';
import {
  ExternalLink,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert } from '@/components/ui/alert';
import { SeverityBadge } from '@/components/brand/severity-badge';
import { useAuth } from '@/features/auth/auth-context';
import type {
  AIRecommendationsRecord,
  InterfaceMode,
  RecommendationDifficulty,
} from '@/types/domain';

export interface RecommendationsApiResponse {
  recommendations: AIRecommendationsRecord;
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

const DIFFICULTY_BADGE: Record<
  RecommendationDifficulty,
  { label: string; variant: 'success' | 'warning' | 'danger' }
> = {
  easy: { label: 'Easy', variant: 'success' },
  moderate: { label: 'Moderate', variant: 'warning' },
  hard: { label: 'Hard', variant: 'danger' },
};

export interface FindingRecommendationsViewProps {
  mode: InterfaceMode;
  data: RecommendationsApiResponse | null;
  loading?: boolean;
  error?: string | null;
  unavailable?: boolean;
  onRequest?: (forceRefresh: boolean) => void;
}

export function FindingRecommendationsView({
  mode,
  data,
  loading = false,
  error = null,
  unavailable = false,
  onRequest,
}: FindingRecommendationsViewProps) {
  const record = data?.recommendations ?? null;
  const output = record?.output ?? null;
  const items = output?.recommendations ?? [];

  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        {!record ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={loading}
            onClick={() => onRequest?.(false)}
          >
            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? 'Loading recommendations…' : 'Get recommendations'}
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
            {loading ? 'Refreshing…' : 'Refresh recommendations'}
          </Button>
        )}

        {data?.usage && (
          <span className="text-[11px] text-text-muted">
            AI quota today: {data.usage.remainingToday}/{data.usage.limitPerDay} remaining
          </span>
        )}
      </div>

      {unavailable && (
        <Alert variant="warning" title="Recommendations service unavailable">
          {error ??
            'Structured recommendations require configured server authentication and PostgreSQL persistence.'}
        </Alert>
      )}

      {!unavailable && error && (
        <Alert variant="error" title="Could not load recommendations">
          {error}
        </Alert>
      )}

      {record && output && (
        <div className="space-y-3 rounded-lg border border-border-subtle bg-canvas/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {data?.usedRuleFallback || record.status === 'fallback' ? (
              <Badge variant="warning">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Rule-based fallback
              </Badge>
            ) : (
              <Badge variant="accent">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                AI recommendations ({record.provider}
                {record.model ? ` · ${record.model}` : ''})
              </Badge>
            )}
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

          <p className="text-xs font-medium text-text-primary">{output.summary}</p>

          {items.length === 0 ? (
            <Alert variant="info" title="No recommendations returned">
              No structured recommendations were produced for this finding.
            </Alert>
          ) : (
            <div className="space-y-3">
              {items.map((item, idx) => {
                const difficultyMeta = DIFFICULTY_BADGE[item.difficulty];
                return (
                  <div
                    key={`${item.finding_id}-${idx}`}
                    className="space-y-2 rounded-md border border-border-subtle bg-surface/60 p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h4 className="text-xs font-semibold text-text-primary">{item.title}</h4>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={difficultyMeta.variant}>
                          Difficulty: {difficultyMeta.label}
                        </Badge>
                        <SeverityBadge severity={item.severity} />
                        <span className="font-mono text-[10px] text-text-muted">
                          Priority {item.priority}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-text-secondary">
                      <strong className="font-medium text-text-primary">Reason:</strong>{' '}
                      {item.rationale}
                    </p>

                    <p className="text-xs leading-relaxed text-teal-300/90">
                      <strong className="font-medium text-teal-200">Expected benefit:</strong>{' '}
                      {item.expected_benefit}
                    </p>

                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                        Actionable steps
                      </p>
                      <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-text-secondary">
                        {item.action_steps.map((step, sIdx) => (
                          <li key={sIdx}>{step}</li>
                        ))}
                      </ol>
                    </div>

                    {mode === 'developer' && (
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-text-muted">
                        <span>Rule: {item.rule_id}</span>
                        <span>Finding: {item.finding_id}</span>
                        <span>Category: {item.category}</span>
                      </div>
                    )}

                    {item.documentation_links.length > 0 && (
                      <div className="flex flex-wrap gap-3 pt-0.5">
                        {item.documentation_links.map((href, lIdx) => (
                          <a
                            key={lIdx}
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                          >
                            Documentation {item.documentation_links.length > 1 ? lIdx + 1 : ''}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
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

export interface FindingRecommendationsPanelProps {
  findingId: string;
  mode: InterfaceMode;
}

export function FindingRecommendationsPanel({
  findingId,
  mode,
}: FindingRecommendationsPanelProps) {
  const { getIdToken } = useAuth();
  const [data, setData] = React.useState<RecommendationsApiResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unavailable, setUnavailable] = React.useState(false);

  async function requestRecommendations(forceRefresh: boolean) {
    setLoading(true);
    setError(null);
    setUnavailable(false);
    try {
      const token = await getIdToken();
      const res = await fetch(
        `/api/findings/${encodeURIComponent(findingId)}/recommendations`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ mode, forceRefresh }),
        }
      );

      const payload = await res.json();
      if (!res.ok) {
        setUnavailable(res.status === 503);
        setError(
          payload?.error?.message ??
            'Unable to load recommendations for this finding right now.'
        );
        return;
      }

      setData(payload as RecommendationsApiResponse);
    } catch {
      setError('Network error while requesting recommendations for this finding.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <FindingRecommendationsView
      mode={mode}
      data={data}
      loading={loading}
      error={error}
      unavailable={unavailable}
      onRequest={requestRecommendations}
    />
  );
}
