import 'server-only';

import { validatePublicWebsiteUrl } from '@/lib/validation/url';
import type { NormalizedScanOutput, ScanRequestInput, WebsiteScannerAdapter } from './types';

export class ScannerStagePendingError extends Error {
  constructor() {
    super(
      'Live website scanning is scheduled for Stage 2. No simulated or hardcoded audit results are returned.'
    );
    this.name = 'ScannerStagePendingError';
  }
}

/**
 * Google PageSpeed Insights API integration architecture (Stage 1 foundation).
 * Stage 2 wires the live HTTP call (with server-side DNS/IP SSRF revalidation,
 * redirect checks, response-size bounds, and timeout enforcement) plus mapping
 * of Lighthouse lab & CrUX field metrics into NormalizedScanOutput.
 */
export class PageSpeedInsightsAdapter implements WebsiteScannerAdapter {
  readonly engineId = 'pagespeed-insights' as const;

  constructor(private readonly options: { apiKey?: string | null; timeoutMs?: number } = {}) {}

  buildRequestUrl(targetUrl: string, deviceProfile: 'mobile' | 'desktop'): URL {
    const check = validatePublicWebsiteUrl(targetUrl);
    if (!check.valid || !check.normalizedUrl) {
      throw new Error(check.errorMessage ?? 'Target URL failed SSRF safety validation.');
    }

    const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
    endpoint.searchParams.set('url', check.normalizedUrl);
    endpoint.searchParams.set('strategy', deviceProfile);
    for (const category of ['performance', 'seo', 'accessibility', 'best-practices']) {
      endpoint.searchParams.append('category', category);
    }
    if (this.options.apiKey) {
      endpoint.searchParams.set('key', this.options.apiKey);
    }
    return endpoint;
  }

  async runAudit(input: ScanRequestInput): Promise<NormalizedScanOutput> {
    // Validate input before failing honestly because live execution activates in Stage 2
    this.buildRequestUrl(input.submittedUrl, input.deviceProfile);
    throw new ScannerStagePendingError();
  }
}
