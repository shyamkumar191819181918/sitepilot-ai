import * as React from 'react';
import { AlertTriangle, Code2, FileQuestion, Info } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import type { FixProposalRecord } from '@/types/domain';

export interface FixPreviewProps {
  proposal: FixProposalRecord;
}

/**
 * Safe code/recommendation preview rendering strictly via React-escaped text
 * inside `<pre><code>`. Never executes HTML/JS or uses `dangerouslySetInnerHTML`.
 */
export function FixPreview({ proposal }: FixPreviewProps) {
  const { validation, patchContent, proposalType } = proposal;

  return (
    <div className="space-y-4">
      {/* Original Source Provenance */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-canvas/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-text-primary">Original Source Context</p>
          {validation.sourceAvailability === 'scanner_reported_element' ? (
            <Badge variant="outline">Reported by scanner</Badge>
          ) : validation.sourceAvailability === 'verified_repository_source' ? (
            <Badge variant="success">Verified repository source</Badge>
          ) : (
            <Badge variant="warning">Source unavailable</Badge>
          )}
        </div>

        {validation.targetSelector && (
          <p className="text-[11px] text-text-secondary">
            Reported selector:{' '}
            <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-blue-300">
              {validation.targetSelector}
            </code>
          </p>
        )}

        {validation.originalSnippet ? (
          <pre className="overflow-x-auto rounded border border-border-subtle bg-surface p-3 font-mono text-[11px] leading-relaxed text-text-primary">
            <code>{validation.originalSnippet}</code>
          </pre>
        ) : (
          <div className="flex items-start gap-2 rounded border border-border-subtle bg-surface/60 px-3 py-2.5 text-xs text-text-muted">
            <FileQuestion className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Original source code is unavailable because no authorised repository is connected.
              SitePilot AI never fabricates original source files.
            </span>
          </div>
        )}
      </div>

      {/* Proposed Change / Recommendation */}
      <div className="space-y-2 rounded-lg border border-amber-500/25 bg-canvas/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            {proposalType === 'code_snippet'
              ? 'Illustrative Proposed Code (not applied)'
              : 'Recommendation Only (no executable code)'}
          </p>
          {validation.language && <Badge variant="outline">{validation.language}</Badge>}
        </div>

        {proposalType === 'code_snippet' && patchContent ? (
          <>
            <p className="flex items-start gap-1.5 text-[11px] text-text-muted">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              This snippet is illustrative only. Review, adapt, and test it in a staging
              environment before manual deployment.
            </p>
            <pre className="overflow-x-auto rounded border border-border-subtle bg-surface p-3 font-mono text-[11px] leading-relaxed text-text-primary">
              <code>{patchContent}</code>
            </pre>
          </>
        ) : (
          <Alert variant="info" title="No executable code generated">
            <span className="inline-flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Follow the manual action steps below. To propose modified code later, generate a new
              proposal with a new identifier and patch hash.
            </span>
          </Alert>
        )}
      </div>
    </div>
  );
}
