import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/pagespeed-sample.json';
import { normalizePageSpeedResponse } from '@/lib/scanner/psi-normalizer';
import { PageSpeedInsightsAdapter } from '@/lib/scanner/pagespeed-adapter';
import { QuotaExceededError, ScanOrchestrator } from '@/lib/scanner/orchestrator';
import { ScanFailureError } from '@/lib/scanner/types';
import type { ScanReportBundle, ScanRepository } from '@/lib/db/scan-repository';
import type { FindingRecord, ScanRecord, ScanResultRecord } from '@/types/domain';

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

function createInMemoryTestRepo(): ScanRepository {
  const scans = new Map<string, ScanRecord>();
  const reports = new Map<string, ScanReportBundle>();
  const findings = new Map<string, FindingRecord>();
  const usage = new Map<string, number>();
  let seq = 0;

  return {
    async createQueuedScan(input) {
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
      const record: ScanRecord = {
        id,
        siteId: input.siteId,
        userId: input.userId,
        submittedUrl: input.submittedUrl,
        status: 'queued',
        deviceProfile: input.deviceProfile,
        scannerVersion: null,
        startedAt: null,
        completedAt: null,
        failureCode: null,
        failureMessageSafe: null,
        createdAt: '2026-12-26T12:00:00.000Z',
      };
      scans.set(id, record);
      return record;
    },
    async markScanRunning(scanId, _userId, startedAt) {
      const s = scans.get(scanId);
      if (s) scans.set(scanId, { ...s, status: 'running', startedAt });
    },
    async completeScanWithResults({ scanId, completedAt, output }) {
      const base = scans.get(scanId)!;
      const scan: ScanRecord = {
        ...base,
        status: 'completed',
        completedAt,
        scannerVersion: output.scannerVersion,
      };
      scans.set(scanId, scan);
      const results: ScanResultRecord[] = output.categoryResults.map((r, i) => ({
        ...r,
        id: `${scanId}-r-${i}`,
        createdAt: completedAt,
      }));
      const storedFindings: FindingRecord[] = output.findings.map((f, i) => {
        const rec: FindingRecord = { ...f, id: `${scanId}-f-${i}`, createdAt: completedAt };
        findings.set(rec.id, rec);
        return rec;
      });
      const bundle = { scan, results, findings: storedFindings };
      reports.set(scanId, bundle);
      return bundle;
    },
    async failScan({ scanId, completedAt, failureCode, failureMessageSafe }) {
      const base = scans.get(scanId)!;
      const failed: ScanRecord = {
        ...base,
        status: 'failed',
        completedAt,
        failureCode,
        failureMessageSafe,
      };
      scans.set(scanId, failed);
      reports.set(scanId, { scan: failed, results: [], findings: [] });
      return failed;
    },
    async findScanReportByIdForUser(scanId, userId) {
      const bundle = reports.get(scanId);
      return bundle && bundle.scan.userId === userId ? bundle : null;
    },
    async listScansBySiteForUser(siteId, userId) {
      return [...scans.values()].filter((s) => s.siteId === siteId && s.userId === userId);
    },
    async findFindingByIdForUser(findingId, userId) {
      const f = findings.get(findingId);
      if (!f) return null;
      const scan = scans.get(f.scanId);
      return scan && scan.userId === userId ? f : null;
    },
    async getDailyScanCount(userId, periodStartDate) {
      return usage.get(`${userId}:${periodStartDate}`) ?? 0;
    },
    async incrementDailyScanCount(userId, periodStartDate) {
      const key = `${userId}:${periodStartDate}`;
      const next = (usage.get(key) ?? 0) + 1;
      usage.set(key, next);
      return next;
    },
  };
}

describe('normalizePageSpeedResponse (fixture)', () => {
  it('extracts all 4 categories and keeps unavailable score as null (never 0)', () => {
    const out = normalizePageSpeedResponse({
      rawJson: fixture,
      scanId: 'scan-1',
      submittedUrl: 'https://example.com/',
      deviceProfile: 'mobile',
    });

    const byCat = Object.fromEntries(out.categoryResults.map((r) => [r.category, r.score]));
    expect(byCat).toEqual({
      performance: 72,
      seo: 89,
      accessibility: null,
      'best-practices': 96,
    });
    expect(out.scannerVersion).toBe('12.4.0');
  });

  it('separates lab metrics from real-user field metrics', () => {
    const out = normalizePageSpeedResponse({
      rawJson: fixture,
      scanId: 'scan-1',
      submittedUrl: 'https://example.com/',
      deviceProfile: 'mobile',
    });

    const lcpLab = out.labMetrics.find((m) => m.key === 'largest-contentful-paint');
    expect(lcpLab?.source).toBe('lab');
    expect(lcpLab?.value).toBe(3850);

    const inpField = out.fieldMetrics.find((m) => m.key === 'INTERACTION_TO_NEXT_PAINT');
    expect(inpField?.source).toBe('field');
    expect(inpField?.value).toBe(190);

    const clsField = out.fieldMetrics.find((m) => m.key === 'CUMULATIVE_LAYOUT_SHIFT_SCORE');
    expect(clsField?.value).toBe(0.12);
  });

  it('produces prioritised, deduplicated findings across all 4 categories with evidence', () => {
    const out = normalizePageSpeedResponse({
      rawJson: fixture,
      scanId: 'scan-1',
      submittedUrl: 'https://example.com/',
      deviceProfile: 'mobile',
    });

    const ruleIds = out.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('label');
    expect(ruleIds).toContain('meta-description');
    expect(ruleIds).toContain('largest-contentful-paint');
    expect(ruleIds).toContain('render-blocking-resources');
    expect(ruleIds).toContain('errors-in-console');
    // Passing audits must NOT appear as findings
    expect(ruleIds).not.toContain('uses-https');
    expect(ruleIds).not.toContain('total-blocking-time');

    const labelFinding = out.findings.find((f) => f.ruleId === 'label')!;
    expect(labelFinding.severity).toBe('critical');
    expect(labelFinding.affectedElement).toContain('<input id="search"');
    expect((labelFinding.evidence.sampleItems as Array<{ selector: string }>)[0]?.selector).toBe(
      'input#search'
    );
    expect(labelFinding.documentationUrl).toContain('dequeuniversity.com');
    // Sorted descending by priority
    for (let i = 1; i < out.findings.length; i += 1) {
      expect(out.findings[i - 1]!.priority).toBeGreaterThanOrEqual(out.findings[i]!.priority);
    }
  });
});

describe('PageSpeedInsightsAdapter', () => {
  it('completes audit against controlled fixture response', async () => {
    const adapter = new PageSpeedInsightsAdapter({
      apiKey: 'secret-test-key',
      dnsLookup: publicDns,
      fetchFn: async (url) => {
        const parsed = new URL(String(url));
        expect(parsed.origin).toBe('https://www.googleapis.com');
        expect(parsed.searchParams.get('strategy')).toBe('desktop');
        expect(parsed.searchParams.get('key')).toBe('secret-test-key');
        return new Response(JSON.stringify(fixture), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const out = await adapter.runAudit({
      scanId: 'scan-desk',
      submittedUrl: 'https://example.com',
      deviceProfile: 'desktop',
    });
    expect(out.deviceProfile).toBe('desktop');
    expect(out.findings.length).toBeGreaterThan(0);
  });

  it('never leaks API keys and maps HTTP error statuses cleanly', async () => {
    const secret = 'SUPER_SECRET_PSI_KEY';
    for (const [status, expectedCode] of [
      [429, 'PSI_QUOTA_EXCEEDED'],
      [400, 'PSI_TARGET_REJECTED'],
      [403, 'PSI_AUTH_ERROR'],
      [503, 'PSI_UPSTREAM_ERROR'],
    ] as const) {
      const adapter = new PageSpeedInsightsAdapter({
        apiKey: secret,
        dnsLookup: publicDns,
        fetchFn: async () => new Response('upstream error', { status }),
      });
      try {
        await adapter.runAudit({
          scanId: 's',
          submittedUrl: 'https://example.com',
          deviceProfile: 'mobile',
        });
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ScanFailureError);
        const scanErr = err as ScanFailureError;
        expect(scanErr.code).toBe(expectedCode);
        expect(scanErr.safeMessage).not.toContain(secret);
      }
    }
  });

  it('blocks DNS rebinding before issuing any PSI API request', async () => {
    let called = false;
    const adapter = new PageSpeedInsightsAdapter({
      dnsLookup: async () => [{ address: '10.0.0.1', family: 4 }],
      fetchFn: async () => {
        called = true;
        return new Response('{}', { status: 200 });
      },
    });

    await expect(
      adapter.runAudit({
        scanId: 's',
        submittedUrl: 'https://evil.example.com',
        deviceProfile: 'mobile',
      })
    ).rejects.toMatchObject({ code: 'DNS_PRIVATE_IP_BLOCKED' });
    expect(called).toBe(false);
  });
});

describe('ScanOrchestrator', () => {
  it('runs mobile and desktop profiles independently and reports partial failure honestly', async () => {
    const repo = createInMemoryTestRepo();
    const adapter = new PageSpeedInsightsAdapter({
      dnsLookup: publicDns,
      fetchFn: async (url) => {
        const strategy = new URL(String(url)).searchParams.get('strategy');
        if (strategy === 'desktop') {
          return new Response('rate limit', { status: 429 });
        }
        return new Response(JSON.stringify(fixture), { status: 200 });
      },
    });

    const orchestrator = new ScanOrchestrator({
      scanner: adapter,
      repository: repo,
      maxScansPerUserPerDay: 3,
      dnsLookup: publicDns,
      now: () => new Date('2026-12-26T12:00:00.000Z'),
    });

    const batch = await orchestrator.runScan({
      userId: 'user-1',
      siteId: 'site-1',
      submittedUrl: 'https://example.com',
      deviceSelection: 'both',
    });

    expect(batch.profiles).toHaveLength(2);
    expect(batch.profiles[0]?.status).toBe('completed');
    expect(batch.profiles[0]?.report?.findings.length).toBeGreaterThan(0);
    expect(batch.profiles[1]?.status).toBe('failed');
    expect(batch.profiles[1]?.errorCode).toBe('PSI_QUOTA_EXCEEDED');
    expect(batch.usage).toEqual({ usedToday: 2, limitPerDay: 3 });

    // Requesting another "both" (2 credits) exceeds 3/day cap
    await expect(
      orchestrator.runScan({
        userId: 'user-1',
        siteId: 'site-1',
        submittedUrl: 'https://example.com',
        deviceSelection: 'both',
      })
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });
});
