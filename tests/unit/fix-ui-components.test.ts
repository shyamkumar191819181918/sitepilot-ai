import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FixDetailView } from '@/features/fixes/fix-detail-view';
import { FixListView } from '@/features/fixes/fix-list-view';
import type { FixProposalBundle, FixProposalRecord } from '@/types/domain';

const HASH = `sha256:${'a'.repeat(64)}`;

function sampleProposal(overrides: Partial<FixProposalRecord> = {}): FixProposalRecord {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    findingId: '11111111-1111-4111-8111-111111111111',
    userId: 'user-owner',
    status: 'PENDING_APPROVAL',
    version: 1,
    proposalType: 'code_snippet',
    patchContent: '<label for="q">Search</label>\n<script>alert("xss")</script>',
    patchHash: HASH,
    assumptions: ['No repository connected.'],
    limitations: ['Approving does not modify any external website.'],
    validation: {
      title: 'Add explicit search label',
      summary: 'Links a label to input#q.',
      rationale: 'Scanner reported rule label failed.',
      actionSteps: ['Add label element.', 'Re-scan page.'],
      originalSnippet: '<input id="q">',
      targetSelector: 'input#q',
      sourceAvailability: 'scanner_reported_element',
      isIllustrative: true,
      language: 'html',
      provider: 'gemini',
      model: 'gemini-helium',
      mode: 'developer',
      usedRuleFallback: false,
      fallbackReason: null,
      warnings: [],
      documentationLinks: ['https://dequeuniversity.com/rules/axe/4.8/label'],
      appliedToExternalSite: false,
    },
    createdAt: '2026-12-26T12:00:00.000Z',
    updatedAt: '2026-12-26T12:00:00.000Z',
    ...overrides,
  };
}

function sampleBundle(overrides: Partial<FixProposalBundle> = {}): FixProposalBundle {
  return {
    proposal: sampleProposal(),
    finding: {
      id: '11111111-1111-4111-8111-111111111111',
      scanId: '22222222-2222-4222-8222-222222222222',
      category: 'accessibility',
      sourceEngine: 'pagespeed-insights',
      ruleId: 'label',
      title: 'Form element lacks an accessible label',
      description: 'Input control has no associated label.',
      severity: 'critical',
      priority: 92,
      priorityReason: 'Category=accessibility',
      affectedUrl: 'https://example.com/',
      affectedElement: '<input id="q">',
      metricValue: null,
      metricUnit: null,
      documentationUrl: 'https://dequeuniversity.com/rules/axe/4.8/label',
      recommendedAction: 'Associate a label.',
    },
    reviews: [
      {
        id: '66666666-6666-4666-8666-666666666666',
        fixProposalId: '55555555-5555-4555-8555-555555555555',
        userId: 'user-owner',
        decision: 'APPROVED',
        patchHashReviewed: HASH,
        comment: 'Reviewed in staging.',
        createdAt: '2026-12-26T12:05:00.000Z',
      },
    ],
    ...overrides,
  };
}

describe('FixListView rendering', () => {
  it('renders loading, empty, unavailable, error, and populated states in Simple and Developer modes', () => {
    expect(
      renderToStaticMarkup(
        React.createElement(FixListView, {
          mode: 'simple',
          proposals: [],
          statusFilter: 'ALL',
          loading: true,
        })
      )
    ).toContain('Loading fix proposals…');

    expect(
      renderToStaticMarkup(
        React.createElement(FixListView, {
          mode: 'simple',
          proposals: [],
          statusFilter: 'ALL',
        })
      )
    ).toContain('No fix proposals yet');

    expect(
      renderToStaticMarkup(
        React.createElement(FixListView, {
          mode: 'simple',
          proposals: [],
          statusFilter: 'ALL',
          unavailable: true,
          error: 'DB not configured.',
        })
      )
    ).toContain('Fix Approval Centre unavailable');

    expect(
      renderToStaticMarkup(
        React.createElement(FixListView, {
          mode: 'simple',
          proposals: [],
          statusFilter: 'ALL',
          error: 'Server error.',
        })
      )
    ).toContain('Could not load fix proposals');

    const devList = renderToStaticMarkup(
      React.createElement(FixListView, {
        mode: 'developer',
        proposals: [sampleProposal()],
        statusFilter: 'PENDING_APPROVAL',
      })
    );
    expect(devList).toContain('Pending Approval');
    expect(devList).toContain('Illustrative Code Snippet');
    expect(devList).toContain('sha256:aaaaaaaaaaaa');
    expect(devList).toContain('does <strong>not</strong> automatically apply changes');
  });
});

describe('FixDetailView rendering', () => {
  it('escapes untrusted patch content safely, separates original vs illustrative code, and shows review controls & history', () => {
    const html = renderToStaticMarkup(
      React.createElement(FixDetailView, {
        mode: 'developer',
        bundle: sampleBundle(),
      })
    );
    expect(html).toContain('Human Review Only — No External Website Changes');
    expect(html).toContain('appliedToExternalSite: false');
    expect(html).toContain('Reported by scanner');
    expect(html).toContain('Illustrative Proposed Code (not applied)');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('Approve proposal');
    expect(html).toContain('Reject proposal');
    expect(html).toContain('Immutable Review History (1)');
    expect(html).toContain('Reviewed in staging.');
    expect(html).toContain('Canonical Patch Hash (v1)');
    expect(html).toContain(HASH);

    // Unsafe documentation URLs tampered in stored data must NEVER become clickable links
    const tamperedDocsHtml = renderToStaticMarkup(
      React.createElement(FixDetailView, {
        mode: 'simple',
        bundle: sampleBundle({
          proposal: sampleProposal({
            validation: {
              ...sampleProposal().validation,
              documentationLinks: [
                'javascript:alert(1)',
                'https://evil-phishing.example/docs',
                'http://web.dev/insecure/',
                'https://user:pass@web.dev/x',
                'https://user@web.dev/x',
                'https://:pass@web.dev/x',
                'https://web.dev/articles/lcp',
              ],
            },
          }),
        }),
      })
    );
    expect(tamperedDocsHtml).not.toContain('javascript:alert(1)');
    expect(tamperedDocsHtml).not.toContain('evil-phishing.example');
    expect(tamperedDocsHtml).not.toContain('http://web.dev/insecure/');
    expect(tamperedDocsHtml).not.toContain('user:pass@web.dev');
    expect(tamperedDocsHtml).not.toContain('user@web.dev');
    expect(tamperedDocsHtml).not.toContain(':pass@web.dev');
    expect(tamperedDocsHtml).toContain('https://web.dev/articles/lcp');
  });

  it('renders unavailable source, recommendation-only, revoke, reopen, locked, conflict, unavailable, and error states', () => {
    const recOnly = sampleBundle({
      proposal: sampleProposal({
        proposalType: 'recommendation',
        patchContent: null,
        status: 'APPROVED',
        validation: {
          ...sampleProposal().validation,
          sourceAvailability: 'unavailable',
          originalSnippet: null,
          targetSelector: null,
          usedRuleFallback: true,
        },
      }),
    });
    const approvedHtml = renderToStaticMarkup(
      React.createElement(FixDetailView, {
        mode: 'simple',
        bundle: recOnly,
        conflictMessage: 'Patch hash mismatch.',
        onReload: () => {},
      })
    );
    expect(approvedHtml).toContain('Source unavailable');
    expect(approvedHtml).toContain('No executable code generated');
    expect(approvedHtml).toContain('Rule-based fallback');
    expect(approvedHtml).toContain('Revoke approval');
    expect(approvedHtml).toContain('Patch hash mismatch.');
    expect(approvedHtml).toContain('Reload latest proposal');

    const rejectedHtml = renderToStaticMarkup(
      React.createElement(FixDetailView, {
        mode: 'simple',
        bundle: sampleBundle({ proposal: sampleProposal({ status: 'REJECTED' }) }),
      })
    );
    expect(rejectedHtml).toContain('Reopen for review');

    const lockedHtml = renderToStaticMarkup(
      React.createElement(FixDetailView, {
        mode: 'simple',
        bundle: sampleBundle({ proposal: sampleProposal({ status: 'CLOSED' }) }),
      })
    );
    expect(lockedHtml).toContain('Review locked');

    expect(
      renderToStaticMarkup(
        React.createElement(FixDetailView, {
          mode: 'simple',
          bundle: null,
          unavailable: true,
          error: 'DB missing.',
        })
      )
    ).toContain('Fix proposal unavailable');

    expect(
      renderToStaticMarkup(
        React.createElement(FixDetailView, {
          mode: 'simple',
          bundle: null,
          error: 'Not found.',
        })
      )
    ).toContain('Could not load fix proposal');
  });
});
