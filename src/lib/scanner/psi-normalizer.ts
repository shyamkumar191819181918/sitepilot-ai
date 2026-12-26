import { z } from 'zod';
import type { AuditCategory, DeviceProfile, FindingRecord, ScanResultRecord, Severity } from '@/types/domain';
import type { FindingClassification, MetricEntry, NormalizedScanOutput } from './types';

const psiAuditRefSchema = z.object({
  id: z.string(),
  weight: z.number().optional(),
  group: z.string().optional(),
});

const psiCategorySchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  score: z.number().min(0).max(1).nullable().optional(),
  auditRefs: z.array(psiAuditRefSchema).optional(),
});

const psiNodeSchema = z.object({
  selector: z.string().max(400).optional(),
  snippet: z.string().max(600).optional(),
  nodeLabel: z.string().max(300).optional(),
});

const psiAuditItemSchema = z
  .object({
    url: z.string().max(1000).optional(),
    node: psiNodeSchema.optional(),
    totalBytes: z.number().optional(),
    wastedBytes: z.number().optional(),
    wastedMs: z.number().optional(),
  })
  .passthrough();

const psiAuditSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  score: z.number().min(0).max(1).nullable().optional(),
  scoreDisplayMode: z.string().optional(),
  numericValue: z.number().finite().optional(),
  numericUnit: z.string().optional(),
  displayValue: z.string().optional(),
  details: z
    .object({
      type: z.string().optional(),
      overallSavingsMs: z.number().finite().optional(),
      overallSavingsBytes: z.number().finite().optional(),
      items: z.array(psiAuditItemSchema).optional(),
    })
    .passthrough()
    .optional(),
});

const psiFieldMetricSchema = z.object({
  percentile: z.number().finite().optional(),
  category: z.string().optional(),
});

export const psiResponseSchema = z.object({
  id: z.string().optional(),
  analysisUTCTimestamp: z.string().optional(),
  loadingExperience: z
    .object({
      id: z.string().optional(),
      overall_category: z.string().optional(),
      metrics: z.record(z.string(), psiFieldMetricSchema).optional(),
    })
    .optional(),
  lighthouseResult: z
    .object({
      requestedUrl: z.string().optional(),
      finalDisplayedUrl: z.string().optional(),
      finalUrl: z.string().optional(),
      lighthouseVersion: z.string().optional(),
      fetchTime: z.string().optional(),
      runtimeError: z
        .object({
          code: z.string().optional(),
          message: z.string().optional(),
        })
        .optional(),
      categories: z.record(z.string(), psiCategorySchema).optional(),
      audits: z.record(z.string(), psiAuditSchema).optional(),
    })
    .optional(),
});

const CATEGORIES: AuditCategory[] = ['performance', 'seo', 'accessibility', 'best-practices'];

const CATEGORY_BASE_WEIGHT: Record<AuditCategory, number> = {
  accessibility: 20,
  performance: 18,
  seo: 15,
  'best-practices': 12,
};

const LAB_METRIC_IDS: Array<{ id: string; label: string; unitFallback: string | null }> = [
  { id: 'largest-contentful-paint', label: 'Largest Contentful Paint (Lab LCP)', unitFallback: 'millisecond' },
  { id: 'cumulative-layout-shift', label: 'Cumulative Layout Shift (Lab CLS)', unitFallback: 'unitless' },
  { id: 'total-blocking-time', label: 'Total Blocking Time (Lab Diagnostic, not INP)', unitFallback: 'millisecond' },
  { id: 'first-contentful-paint', label: 'First Contentful Paint (Lab FCP)', unitFallback: 'millisecond' },
  { id: 'speed-index', label: 'Speed Index (Lab)', unitFallback: 'millisecond' },
];

const FIELD_METRIC_KEYS: Array<{ key: string; label: string; unit: string }> = [
  { key: 'LARGEST_CONTENTFUL_PAINT_MS', label: 'Largest Contentful Paint (Field LCP, p75)', unit: 'millisecond' },
  { key: 'INTERACTION_TO_NEXT_PAINT', label: 'Interaction to Next Paint (Field INP, p75)', unit: 'millisecond' },
  { key: 'CUMULATIVE_LAYOUT_SHIFT_SCORE', label: 'Cumulative Layout Shift (Field CLS, p75)', unit: 'unitless' },
  { key: 'FIRST_CONTENTFUL_PAINT_MS', label: 'First Contentful Paint (Field FCP, p75)', unit: 'millisecond' },
];

const NON_ACTIONABLE_DISPLAY_MODES = new Set([
  'notApplicable',
  'manual',
  'informative',
  'error',
]);

/**
 * Deterministic rule-based classification (SITEPILOT_MASTER_SPEC.md section 6.5).
 * AI may explain this priority but never silently overrides it.
 */
export function classifyFindingPriority(params: {
  category: AuditCategory;
  score: number | null;
  weight: number;
  scoreDisplayMode: string;
}): FindingClassification {
  const { category, score, weight, scoreDisplayMode } = params;
  const deficit = score === null ? 0.5 : Math.max(0, 1 - score);
  const weightBoost = Math.min(20, Math.round(weight * 2));
  const rawPriority = Math.min(
    100,
    Math.round(CATEGORY_BASE_WEIGHT[category] + deficit * 60 + weightBoost)
  );

  let severity: Severity;
  if (scoreDisplayMode === 'informative' || score === null) {
    severity = 'informational';
  } else if (score === 0 && (category === 'accessibility' || weight >= 5 || rawPriority >= 80)) {
    severity = 'critical';
  } else if (score < 0.5) {
    severity = 'high';
  } else if (score < 0.9) {
    severity = 'medium';
  } else {
    severity = 'low';
  }

  const scoreLabel = score === null ? 'unavailable' : `${Math.round(score * 100)}/100`;
  const priorityReason = `Category=${category} (base ${CATEGORY_BASE_WEIGHT[category]}), audit score=${scoreLabel}, weight=${weight}, mode=${scoreDisplayMode}.`;

  return { severity, priority: rawPriority, priorityReason };
}

function extractSafeDocUrl(markdownDescription: string): string | null {
  const match = markdownDescription.match(/https:\/\/[a-zA-Z0-9.-]+(?:\/[^\s)"']*)?/);
  if (!match) return null;
  try {
    const parsed = new URL(match[0]);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'developer.chrome.com' ||
        parsed.hostname === 'web.dev' ||
        parsed.hostname === 'dequeuniversity.com' ||
        parsed.hostname === 'developers.google.com')
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function stripMarkdownLinks(text: string): string {
  return text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1').trim();
}

function extractAffectedEvidence(audit: z.infer<typeof psiAuditSchema>) {
  const items = audit.details?.items ?? [];
  const first = items[0];
  const affectedUrl =
    typeof first?.url === 'string' && /^https?:\/\//i.test(first.url) ? first.url : null;
  const affectedElement =
    first?.node?.snippet?.slice(0, 400) ??
    first?.node?.selector?.slice(0, 300) ??
    first?.node?.nodeLabel?.slice(0, 200) ??
    null;

  const evidence: Record<string, unknown> = {
    score: audit.score ?? null,
    scoreDisplayMode: audit.scoreDisplayMode ?? null,
    displayValue: audit.displayValue ?? null,
    itemCount: items.length,
  };
  if (typeof audit.details?.overallSavingsMs === 'number') {
    evidence.overallSavingsMs = audit.details.overallSavingsMs;
  }
  if (typeof audit.details?.overallSavingsBytes === 'number') {
    evidence.overallSavingsBytes = audit.details.overallSavingsBytes;
  }
  if (items.length > 0) {
    evidence.sampleItems = items.slice(0, 3).map((item) => ({
      url: typeof item.url === 'string' ? item.url.slice(0, 300) : null,
      selector: item.node?.selector?.slice(0, 200) ?? null,
      wastedMs: typeof item.wastedMs === 'number' ? item.wastedMs : null,
      wastedBytes: typeof item.wastedBytes === 'number' ? item.wastedBytes : null,
    }));
  }

  return { affectedUrl, affectedElement, evidence };
}

/**
 * Normalises a raw PageSpeed Insights v5 JSON payload into SitePilot's
 * structured category scores, lab vs field metrics, and prioritised findings.
 * Never fabricates missing scores or turns unavailable values into 0.
 */
export function normalizePageSpeedResponse(params: {
  rawJson: unknown;
  scanId: string;
  submittedUrl: string;
  deviceProfile: DeviceProfile;
}): NormalizedScanOutput {
  const parsed = psiResponseSchema.safeParse(params.rawJson);
  if (!parsed.success) {
    throw new Error('PageSpeed Insights response did not match the expected schema.');
  }

  const lh = parsed.data.lighthouseResult;
  if (!lh) {
    throw new Error('PageSpeed Insights response did not include lighthouseResult.');
  }

  if (lh.runtimeError?.code && lh.runtimeError.code !== 'NO_ERROR') {
    throw new Error(
      `Audit engine runtime error (${lh.runtimeError.code}): ${
        lh.runtimeError.message ?? 'Page could not be audited.'
      }`
    );
  }

  const categories = lh.categories ?? {};
  const audits = lh.audits ?? {};

  // 1. Lab metrics (clearly marked as simulated lab data)
  const labMetrics: MetricEntry[] = [];
  for (const meta of LAB_METRIC_IDS) {
    const audit = audits[meta.id];
    labMetrics.push({
      key: meta.id,
      label: meta.label,
      value: typeof audit?.numericValue === 'number' ? audit.numericValue : null,
      unit: audit?.numericUnit ?? meta.unitFallback,
      displayValue: audit?.displayValue ?? null,
      source: 'lab',
    });
  }

  // 2. Real-user Field metrics (CrUX loadingExperience, when returned)
  const fieldMetrics: MetricEntry[] = [];
  const rawField = parsed.data.loadingExperience?.metrics ?? {};
  for (const meta of FIELD_METRIC_KEYS) {
    const metric = rawField[meta.key];
    if (!metric) continue;
    const value =
      typeof metric.percentile === 'number'
        ? meta.key === 'CUMULATIVE_LAYOUT_SHIFT_SCORE'
          ? metric.percentile / 100
          : metric.percentile
        : null;
    fieldMetrics.push({
      key: meta.key,
      label: meta.label,
      value,
      unit: meta.unit,
      displayValue:
        value === null
          ? null
          : meta.unit === 'millisecond'
            ? `${value} ms`
            : value.toFixed(2),
      category: metric.category ?? null,
      source: 'field',
    });
  }

  // 3. Category results for all 4 pillars (score null when omitted by engine)
  const categoryResults: Omit<ScanResultRecord, 'id' | 'createdAt'>[] = CATEGORIES.map(
    (category) => {
      const cat = categories[category];
      const score =
        typeof cat?.score === 'number' && Number.isFinite(cat.score)
          ? Math.round(cat.score * 100)
          : null;

      const metricsMap: Record<string, string | number | null> = {};
      if (category === 'performance') {
        for (const m of labMetrics) {
          metricsMap[`lab:${m.key}`] = m.value;
        }
        for (const m of fieldMetrics) {
          metricsMap[`field:${m.key}`] = m.value;
        }
      }

      return {
        scanId: params.scanId,
        category,
        score,
        scoreSource: 'pagespeed-insights',
        scoreMode: category === 'performance' && fieldMetrics.length > 0 ? 'mixed' : 'lab',
        metrics: metricsMap,
      };
    }
  );

  // 4. Normalised findings across all 4 categories (deduplicated per category+ruleId)
  const findings: Omit<FindingRecord, 'id' | 'createdAt'>[] = [];
  const seen = new Set<string>();

  for (const category of CATEGORIES) {
    const refs = categories[category]?.auditRefs ?? [];
    for (const ref of refs) {
      const audit = audits[ref.id];
      if (!audit) continue;
      const displayMode = audit.scoreDisplayMode ?? 'unknown';
      if (NON_ACTIONABLE_DISPLAY_MODES.has(displayMode)) continue;

      const score = typeof audit.score === 'number' ? audit.score : null;
      // Record actionable failed/needs-improvement audits only
      if (score === null || score >= 0.9) continue;

      const dedupeKey = `${category}:${audit.id}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const classification = classifyFindingPriority({
        category,
        score,
        weight: ref.weight ?? 0,
        scoreDisplayMode: displayMode,
      });

      const rawDesc = audit.description ?? '';
      const { affectedUrl, affectedElement, evidence } = extractAffectedEvidence(audit);

      findings.push({
        scanId: params.scanId,
        category,
        sourceEngine: 'pagespeed-insights',
        ruleId: audit.id,
        title: audit.title ?? audit.id,
        description: stripMarkdownLinks(rawDesc) || `Audit rule "${audit.id}" reported an issue.`,
        severity: classification.severity,
        priority: classification.priority,
        priorityReason: classification.priorityReason,
        evidence,
        affectedUrl,
        affectedElement,
        metricValue: typeof audit.numericValue === 'number' ? audit.numericValue : null,
        metricUnit: audit.numericUnit ?? null,
        documentationUrl: extractSafeDocUrl(rawDesc),
        recommendedAction: audit.displayValue
          ? `Address "${audit.title ?? audit.id}" (${audit.displayValue}) and re-scan to verify.`
          : `Review the official documentation for "${audit.id}" and re-scan after deploying a fix.`,
      });
    }
  }

  findings.sort((a, b) => b.priority - a.priority);

  const limitations: string[] = [
    'Automated accessibility checks detect only a subset of barriers and do not establish legal compliance or certification.',
    'Lab metrics (including TBT) are simulated diagnostics; Total Blocking Time does not replace real-user Interaction to Next Paint (INP).',
    'Passing technical SEO checks does not guarantee search engine indexing or ranking.',
  ];
  if (fieldMetrics.length === 0) {
    limitations.push(
      'Real-user field data (CrUX) was not returned by PageSpeed Insights for this URL; only lab diagnostics are shown.'
    );
  }

  return {
    scannerVersion: lh.lighthouseVersion ?? null,
    sourceEngine: 'pagespeed-insights',
    requestedUrl: lh.requestedUrl ?? params.submittedUrl,
    finalUrl: lh.finalDisplayedUrl ?? lh.finalUrl ?? null,
    deviceProfile: params.deviceProfile,
    fetchedAt: lh.fetchTime ?? parsed.data.analysisUTCTimestamp ?? null,
    categoryResults,
    findings,
    labMetrics,
    fieldMetrics,
    limitations,
  };
}
