import 'server-only';

import {
  defaultDnsLookup,
  readResponseWithByteLimit,
  validatePublicTargetWithDns,
  type DnsLookupFn,
} from '@/lib/security/ssrf-guard';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';
import { normalizePageSpeedResponse } from './psi-normalizer';
import {
  ScanFailureError,
  type NormalizedScanOutput,
  type ScanRequestInput,
  type WebsiteScannerAdapter,
} from './types';

const PSI_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_BYTES = 5_242_880;

export interface PageSpeedAdapterOptions {
  apiKey?: string | null;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
}

/**
 * Google PageSpeed Insights v5 API adapter (Stage 2).
 *
 * Security invariants:
 * - Target URL passes strict SSRF syntax + DNS validation before requesting PSI.
 * - Outbound request goes ONLY to https://www.googleapis.com with redirect: 'error'.
 * - API key stays strictly server-side and is never returned in error messages.
 * - Response size and execution time are strictly bounded.
 * - Never fabricates or returns mock results on failure or missing data.
 */
export class PageSpeedInsightsAdapter implements WebsiteScannerAdapter {
  readonly engineId = 'pagespeed-insights' as const;
  private readonly apiKey: string | null;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly fetchFn: typeof fetch;
  private readonly dnsLookup: DnsLookupFn;

  constructor(options: PageSpeedAdapterOptions = {}) {
    this.apiKey = options.apiKey?.trim() || null;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_BYTES;
    this.fetchFn = options.fetchFn ?? fetch;
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  }

  buildRequestUrl(targetUrl: string, deviceProfile: 'mobile' | 'desktop'): URL {
    const check = validatePublicWebsiteUrl(targetUrl);
    if (!check.valid || !check.normalizedUrl) {
      throw new ScanFailureError(
        check.errorCode ?? 'URL_INVALID',
        check.errorMessage ?? 'Target URL failed SSRF safety validation.',
        false
      );
    }

    const endpoint = new URL(PSI_ENDPOINT);
    endpoint.searchParams.set('url', check.normalizedUrl);
    endpoint.searchParams.set('strategy', deviceProfile);
    for (const category of ['performance', 'seo', 'accessibility', 'best-practices']) {
      endpoint.searchParams.append('category', category);
    }
    if (this.apiKey) {
      endpoint.searchParams.set('key', this.apiKey);
    }
    return endpoint;
  }

  async runAudit(input: ScanRequestInput): Promise<NormalizedScanOutput> {
    // 1. Re-validate syntax + DNS records right before invoking PSI
    const targetCheck = await validatePublicTargetWithDns(input.submittedUrl, this.dnsLookup);
    if (!targetCheck.valid || !targetCheck.normalizedUrl) {
      throw new ScanFailureError(
        targetCheck.errorCode ?? 'SSRF_BLOCKED',
        targetCheck.errorMessage ?? 'Submitted URL failed safety validation.',
        false
      );
    }

    const endpoint = this.buildRequestUrl(targetCheck.normalizedUrl, input.deviceProfile);
    const timeoutMs = input.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(endpoint.toString(), {
        method: 'GET',
        redirect: 'error', // Refuse unexpected redirects away from googleapis.com
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ScanFailureError(
          'SCAN_TIMEOUT',
          `PageSpeed Insights audit timed out after ${timeoutMs} ms.`,
          true
        );
      }
      throw new ScanFailureError(
        'SCAN_NETWORK_ERROR',
        'Could not reach the PageSpeed Insights audit service.',
        true
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      if (response.status === 429) {
        throw new ScanFailureError(
          'PSI_QUOTA_EXCEEDED',
          'PageSpeed Insights quota limit reached. Please retry later.',
          true
        );
      }
      if (response.status === 400) {
        throw new ScanFailureError(
          'PSI_TARGET_REJECTED',
          'PageSpeed Insights could not audit the submitted URL. Verify the page is publicly accessible.',
          false
        );
      }
      if (response.status === 403) {
        throw new ScanFailureError(
          'PSI_AUTH_ERROR',
          'PageSpeed Insights API key was rejected or lacks permission.',
          false
        );
      }
      throw new ScanFailureError(
        'PSI_UPSTREAM_ERROR',
        `PageSpeed Insights returned an error status (HTTP ${response.status}).`,
        response.status >= 500
      );
    }

    let rawText: string;
    try {
      rawText = await readResponseWithByteLimit(response, this.maxResponseBytes);
    } catch {
      throw new ScanFailureError(
        'SCAN_RESPONSE_TOO_LARGE',
        'Audit response exceeded the maximum allowed size limit.',
        false
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      throw new ScanFailureError(
        'PSI_INVALID_JSON',
        'PageSpeed Insights returned invalid JSON output.',
        true
      );
    }

    try {
      return normalizePageSpeedResponse({
        rawJson,
        scanId: input.scanId,
        submittedUrl: targetCheck.normalizedUrl,
        deviceProfile: input.deviceProfile,
      });
    } catch (err) {
      const safe =
        err instanceof Error ? err.message : 'Unable to normalise audit engine response.';
      throw new ScanFailureError('PSI_PARSE_ERROR', safe, false);
    }
  }
}
