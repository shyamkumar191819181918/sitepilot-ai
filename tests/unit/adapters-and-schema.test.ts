import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPublicFirebaseConfig } from '@/lib/env/client';
import {
  PageSpeedInsightsAdapter,
  ScannerStagePendingError,
} from '@/lib/scanner/pagespeed-adapter';
import { RuleBasedExplanationAdapter } from '@/lib/ai/provider-adapter';

describe('Environment configuration safety', () => {
  it('treats missing or placeholder Firebase values as unconfigured', () => {
    expect(getPublicFirebaseConfig()).toBeNull();
  });
});

describe('PageSpeedInsightsAdapter (Stage 1 architecture)', () => {
  it('builds a valid PSI endpoint URL for public targets and blocks private targets', () => {
    const adapter = new PageSpeedInsightsAdapter();
    const endpoint = adapter.buildRequestUrl('https://example.com', 'mobile');
    expect(endpoint.origin).toBe('https://www.googleapis.com');
    expect(endpoint.searchParams.get('url')).toBe('https://example.com/');
    expect(endpoint.searchParams.get('strategy')).toBe('mobile');
    expect(endpoint.searchParams.getAll('category')).toEqual([
      'performance',
      'seo',
      'accessibility',
      'best-practices',
    ]);

    expect(() => adapter.buildRequestUrl('http://169.254.169.254', 'desktop')).toThrow();
  });

  it('rejects live runAudit honestly during Stage 1 without faking scan results', async () => {
    const adapter = new PageSpeedInsightsAdapter();
    await expect(
      adapter.runAudit({
        scanId: '00000000-0000-0000-0000-000000000001',
        submittedUrl: 'https://example.com',
        deviceProfile: 'mobile',
      })
    ).rejects.toBeInstanceOf(ScannerStagePendingError);
  });
});

describe('RuleBasedExplanationAdapter', () => {
  it('produces schema-valid guidance grounded strictly in stored finding metadata', async () => {
    const adapter = new RuleBasedExplanationAdapter();
    const result = await adapter.explainFinding({
      mode: 'developer',
      finding: {
        category: 'accessibility',
        sourceEngine: 'lighthouse',
        ruleId: 'label',
        title: 'Form element lacks an accessible label',
        description: 'Input control has no associated label.',
        severity: 'medium',
        evidence: { snippet: '<input type="search">' },
        affectedUrl: 'https://example.com/',
        affectedElement: 'input#q',
        metricValue: null,
        metricUnit: null,
        recommendedAction: 'Associate a <label> element with the input.',
      },
    });
    expect(result.usedRuleFallback).toBe(true);
    expect(result.output.technical_explanation).toContain('label');
    expect(result.output.code_example).toBeNull();
  });
});

describe('PostgreSQL schema migration integrity', () => {
  it('declares all 11 core relational tables with RLS and no Firestore references', () => {
    const sqlPath = path.resolve(process.cwd(), 'sql/migrations/0001_initial_schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    const requiredTables = [
      'profiles',
      'sites',
      'scans',
      'scan_results',
      'findings',
      'ai_explanations',
      'fix_proposals',
      'fix_reviews',
      'github_connections',
      'activity_logs',
      'usage_limits',
    ];
    for (const table of requiredTables) {
      expect(sql, `Missing table ${table}`).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      expect(sql, `Missing RLS on ${table}`).toContain(
        `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`
      );
    }
    expect(sql.toLowerCase()).not.toContain('firestore');
  });
});
