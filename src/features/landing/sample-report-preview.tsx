'use client';

import * as React from 'react';
import { ExternalLink, FileCode2, Info, Sparkles } from 'lucide-react';
import { ModeToggle } from '@/components/brand/mode-toggle';
import { SeverityBadge } from '@/components/brand/severity-badge';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import type { InterfaceMode, Severity } from '@/types/domain';

interface SampleFinding {
  id: string;
  category: string;
  severity: Severity;
  ruleId: string;
  source: string;
  title: string;
  simpleSummary: string;
  simpleImpact: string;
  developerDetail: string;
  element: string;
  metric: string;
  snippet: string;
}

const SAMPLE_FINDINGS: SampleFinding[] = [
  {
    id: 'sample-1',
    category: 'Performance',
    severity: 'high',
    ruleId: 'largest-contentful-paint',
    source: 'Lighthouse (Illustrative)',
    title: 'Hero image delays main page rendering',
    simpleSummary:
      'Your main top banner image loads slowly on mobile connections, making the page feel hesitant before visitors can read the headline.',
    simpleImpact:
      'Visitors on cellular connections wait longer before seeing your primary message.',
    developerDetail:
      'Unoptimised PNG hero asset loaded without explicit fetchpriority or responsive srcset. Lab LCP example exceeded target threshold.',
    element: 'img.hero-banner[src="/images/hero-raw.png"]',
    metric: 'Lab example: 3.8 s (illustrative)',
    snippet: `<img\n  src="/images/hero.webp"\n  alt="Workshop interior"\n  width={1200}\n  height={675}\n  fetchPriority="high"\n/>`,
  },
  {
    id: 'sample-2',
    category: 'Accessibility',
    severity: 'medium',
    ruleId: 'label',
    source: 'axe-core / Lighthouse (Illustrative)',
    title: 'Search input is missing an accessible label',
    simpleSummary:
      'People using screen readers hear an unlabeled text box instead of knowing it is used to search your site.',
    simpleImpact:
      'Keyboard and assistive-technology visitors may struggle to find pages or services.',
    developerDetail:
      'Form control lacks an associated <label for="...">, aria-label, or aria-labelledby attribute.',
    element: 'input#site-search[type="search"]',
    metric: '1 element flagged (illustrative)',
    snippet: `<label htmlFor="site-search" className="sr-only">\n  Search services\n</label>\n<input id="site-search" type="search" />`,
  },
  {
    id: 'sample-3',
    category: 'SEO',
    severity: 'low',
    ruleId: 'meta-description',
    source: 'Lighthouse (Illustrative)',
    title: 'Page is missing a concise meta description',
    simpleSummary:
      'Search engines do not have a dedicated summary sentence to display below your page title in search results.',
    simpleImpact:
      'Adding a clear, honest summary helps visitors decide whether your page answers their question.',
    developerDetail:
      'No <meta name="description"> tag detected in document <head>. Audit does not guarantee search engine indexing.',
    element: 'head > meta[name="description"]',
    metric: 'Missing element (illustrative)',
    snippet: `<meta\n  name="description"\n  content="Clear overview of your services, pricing transparency, and contact details."\n/>`,
  },
];

export function SampleReportPreview() {
  const [mode, setMode] = React.useState<InterfaceMode>('simple');

  return (
    <Card className="overflow-hidden border-border-strong/80 bg-surface">
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between bg-surface-elevated/50">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="warning">
              <Info className="h-3 w-3" aria-hidden="true" />
              Illustrative Sample Data — Not a Live Scan
            </Badge>
            <Badge variant="outline">Mobile Profile Example</Badge>
          </div>
          <p className="text-xs text-text-secondary">
            Preview how SitePilot AI presents identical underlying audit findings in both modes.
          </p>
        </div>
        <ModeToggle mode={mode} onChange={setMode} />
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Performance', value: '—', note: 'Sample layout' },
            { label: 'SEO', value: '—', note: 'Sample layout' },
            { label: 'Accessibility', value: '—', note: 'Sample layout' },
            { label: 'Best Practices', value: '—', note: 'Sample layout' },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-border-subtle bg-canvas/70 px-3.5 py-3"
            >
              <p className="text-[11px] font-medium text-text-secondary">{item.label}</p>
              <p className="mt-1 font-mono text-lg font-semibold text-text-primary">{item.value}</p>
              <p className="text-[10px] text-text-muted">{item.note}</p>
            </div>
          ))}
        </div>

        <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-canvas/60">
          {SAMPLE_FINDINGS.map((finding) => (
            <article key={finding.id} className="p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityBadge severity={finding.severity} />
                    <span className="text-[11px] font-medium text-text-muted">
                      {finding.category}
                    </span>
                    {mode === 'developer' && (
                      <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-blue-300">
                        {finding.ruleId}
                      </code>
                    )}
                  </div>
                  <h4 className="text-sm font-semibold text-text-primary">{finding.title}</h4>
                </div>
                <span className="text-[11px] text-text-muted">{finding.source}</span>
              </div>

              {mode === 'simple' ? (
                <div className="space-y-2 text-xs leading-relaxed text-text-secondary">
                  <p>{finding.simpleSummary}</p>
                  <p className="flex items-start gap-1.5 text-teal-300/90">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-medium text-teal-200">Why it matters:</strong>{' '}
                      {finding.simpleImpact}
                    </span>
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-text-secondary">
                    {finding.developerDetail}
                  </p>
                  <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                    <div className="rounded border border-border-subtle bg-surface px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                        Affected Element
                      </span>
                      <code className="mt-0.5 block truncate font-mono text-text-primary">
                        {finding.element}
                      </code>
                    </div>
                    <div className="rounded border border-border-subtle bg-surface px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wider text-text-muted">
                        Diagnostic Evidence
                      </span>
                      <span className="mt-0.5 block font-mono text-amber-300">
                        {finding.metric}
                      </span>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-border-subtle bg-[#050810] p-3">
                    <div className="mb-2 flex items-center justify-between text-[10px] text-text-muted">
                      <span className="inline-flex items-center gap-1">
                        <FileCode2 className="h-3 w-3 text-blue-400" aria-hidden="true" />
                        Illustrative fix example (requires human review)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        No live change made
                      </span>
                    </div>
                    <pre className="font-mono text-[11px] leading-relaxed text-slate-200">
                      <code>{finding.snippet}</code>
                    </pre>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
