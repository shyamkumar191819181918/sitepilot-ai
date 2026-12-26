import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  FindingExplanationView,
  type ExplainApiResponse,
} from '@/features/ai/finding-explanation-panel';
import {
  FindingRecommendationsView,
  type RecommendationsApiResponse,
} from '@/features/ai/finding-recommendations-panel';

function sampleExplainData(overrides: Partial<ExplainApiResponse> = {}): ExplainApiResponse {
  return {
    explanation: {
      id: '33333333-3333-4333-8333-333333333333',
      findingId: '11111111-1111-4111-8111-111111111111',
      provider: 'gemini',
      model: 'gemini-helium',
      mode: 'developer',
      status: 'completed',
      createdAt: '2026-12-26T12:00:00.000Z',
      output: {
        summary: 'Form input lacks an accessible label.',
        plain_language_explanation: 'Screen readers need a clear label for this field.',
        technical_explanation: 'Lighthouse rule "label" failed on <input id="q">.',
        impact: 'Users relying on assistive technology may miss the input purpose.',
        recommended_steps: ['Add a <label> linked to the input.', 'Re-scan to verify.'],
        code_example: '<label for="q">Search</label>\n<input id="q" type="search">',
        assumptions: ['Assumes standard HTML markup.'],
        limitations: ['Automated checks do not establish legal compliance.'],
        confidence: 'high',
      },
    },
    usedRuleFallback: false,
    fallbackReason: null,
    cached: false,
    warnings: [],
    usage: { usedToday: 1, limitPerDay: 10, remainingToday: 9 },
    ...overrides,
  };
}

function sampleRecData(
  overrides: Partial<RecommendationsApiResponse> = {}
): RecommendationsApiResponse {
  return {
    recommendations: {
      id: '44444444-4444-4444-8444-444444444444',
      findingId: '11111111-1111-4111-8111-111111111111',
      provider: 'gemini',
      model: 'gemini-helium',
      mode: 'simple',
      status: 'completed',
      createdAt: '2026-12-26T12:00:00.000Z',
      output: {
        summary: 'Prioritised actions for missing form label.',
        recommendations: [
          {
            title: 'Add explicit form label',
            rationale: 'Scanner reported rule "label" failed.',
            action_steps: ['Insert a <label for="q"> element.', 'Test with keyboard and screen reader.'],
            difficulty: 'easy',
            expected_benefit: 'Makes the search field understandable to assistive technology users.',
            documentation_links: ['https://dequeuniversity.com/rules/axe/4.8/label'],
            finding_id: '11111111-1111-4111-8111-111111111111',
            rule_id: 'label',
            category: 'accessibility',
            severity: 'critical',
            priority: 92,
          },
        ],
        assumptions: ['No repository access.'],
        limitations: ['Re-scan required to verify changes.'],
      },
    },
    usedRuleFallback: false,
    fallbackReason: null,
    cached: false,
    warnings: [],
    usage: { usedToday: 2, limitPerDay: 10, remainingToday: 8 },
    ...overrides,
  };
}

describe('FindingExplanationView rendering', () => {
  it('renders Simple Mode without technical block or code snippet, and Developer Mode with both plus illustrative warning', () => {
    const simpleHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, {
        mode: 'simple',
        data: sampleExplainData(),
        documentationUrl: 'https://dequeuniversity.com/rules/axe/4.8/label',
      })
    );
    expect(simpleHtml).toContain('Simple Mode');
    expect(simpleHtml).toContain('Screen readers need a clear label');
    expect(simpleHtml).toContain('Reference documentation');
    expect(simpleHtml).not.toContain('Technical explanation');
    expect(simpleHtml).not.toContain('Illustrative code suggestion');

    const devHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, {
        mode: 'developer',
        data: sampleExplainData(),
        documentationUrl: 'https://dequeuniversity.com/rules/axe/4.8/label',
      })
    );
    expect(devHtml).toContain('Developer Mode');
    expect(devHtml).toContain('Technical explanation');
    expect(devHtml).toContain('Illustrative code suggestion (not applied)');
    expect(devHtml).toContain('does not automatically apply');
    expect(devHtml).toContain('&lt;label for=&quot;q&quot;&gt;Search&lt;/label&gt;');
  });

  it('renders loading, rule-based fallback, unavailable, and error states cleanly', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, { mode: 'simple', data: null, loading: true })
    );
    expect(loadingHtml).toContain('Explaining…');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, {
        mode: 'simple',
        data: sampleExplainData({
          usedRuleFallback: true,
          fallbackReason: 'AI_TIMEOUT',
          warnings: ['Fell back to deterministic guidance.'],
        }),
      })
    );
    expect(fallbackHtml).toContain('Rule-based fallback');
    expect(fallbackHtml).toContain('AI_TIMEOUT');
    expect(fallbackHtml).toContain('Fell back to deterministic guidance.');

    const unavailableHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, {
        mode: 'simple',
        data: null,
        unavailable: true,
        error: 'DB not configured.',
      })
    );
    expect(unavailableHtml).toContain('Explanation service unavailable');
    expect(unavailableHtml).toContain('DB not configured.');

    const errorHtml = renderToStaticMarkup(
      React.createElement(FindingExplanationView, {
        mode: 'simple',
        data: null,
        error: 'Request failed.',
      })
    );
    expect(errorHtml).toContain('Could not load explanation');
    expect(errorHtml).toContain('Request failed.');
  });
});

describe('FindingRecommendationsView rendering', () => {
  it('renders structured recommendation fields, difficulty, expected benefit, doc links, and mode switch parity', () => {
    const simpleHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, {
        mode: 'simple',
        data: sampleRecData(),
      })
    );
    expect(simpleHtml).toContain('Add explicit form label');
    expect(simpleHtml).toContain('Difficulty: Easy');
    expect(simpleHtml).toContain('Expected benefit:');
    expect(simpleHtml).toContain('Priority 92');
    expect(simpleHtml).toContain('https://dequeuniversity.com/rules/axe/4.8/label');
    expect(simpleHtml).toContain('Simple Mode');
    expect(simpleHtml).not.toContain('Rule: label');

    const devHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, {
        mode: 'developer',
        data: sampleRecData(),
      })
    );
    expect(devHtml).toContain('Developer Mode');
    expect(devHtml).toContain('Rule: label');
    expect(devHtml).toContain('Finding: 11111111-1111-4111-8111-111111111111');
  });

  it('renders loading, empty, fallback, unavailable, and error states cleanly', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, { mode: 'simple', data: null, loading: true })
    );
    expect(loadingHtml).toContain('Loading recommendations…');

    const emptyData = sampleRecData();
    emptyData.recommendations.output.recommendations = [];
    const emptyHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, { mode: 'simple', data: emptyData })
    );
    expect(emptyHtml).toContain('No recommendations returned');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, {
        mode: 'simple',
        data: sampleRecData({ usedRuleFallback: true, fallbackReason: 'DAILY_QUOTA_EXCEEDED' }),
      })
    );
    expect(fallbackHtml).toContain('Rule-based fallback');
    expect(fallbackHtml).toContain('DAILY_QUOTA_EXCEEDED');

    const unavailableHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, {
        mode: 'simple',
        data: null,
        unavailable: true,
        error: 'Auth not configured.',
      })
    );
    expect(unavailableHtml).toContain('Recommendations service unavailable');

    const errorHtml = renderToStaticMarkup(
      React.createElement(FindingRecommendationsView, {
        mode: 'simple',
        data: null,
        error: 'Upstream error.',
      })
    );
    expect(errorHtml).toContain('Could not load recommendations');
  });
});
