import 'server-only';

import dns from 'node:dns/promises';
import {
  isBlockedIpv4,
  isBlockedIpv6,
  parseIpv4,
  validatePublicWebsiteUrl,
  type UrlValidationResult,
} from '@/lib/validation/url';

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddressRecord[]>;

export interface SafeTargetCheckResult {
  valid: boolean;
  normalizedUrl: string | null;
  resolvedAddresses: string[];
  errorCode: string | null;
  errorMessage: string | null;
}

export const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
};

/**
 * Validates a resolved IP literal against all blocked IPv4/IPv6 ranges.
 */
export function checkResolvedIpSafety(address: string): string | null {
  const trimmed = address.trim();
  if (!trimmed) return 'Empty resolved IP address is blocked.';

  const ipv4 = parseIpv4(trimmed);
  if (ipv4) {
    return isBlockedIpv4(ipv4);
  }

  if (trimmed.includes(':')) {
    return isBlockedIpv6(trimmed);
  }

  return 'Unrecognised resolved IP format is blocked.';
}

/**
 * Resolves DNS records for a hostname and rejects if ANY returned A/AAAA record
 * points to loopback, private RFC1918, link-local / cloud metadata, CGNAT,
 * multicast, reserved, or IPv4-mapped IPv6 addresses.
 */
export async function resolveAndValidatePublicHost(
  hostname: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<SafeTargetCheckResult> {
  const literalErr =
    parseIpv4(hostname) || hostname.includes(':') ? checkResolvedIpSafety(hostname) : null;
  if (literalErr) {
    return {
      valid: false,
      normalizedUrl: null,
      resolvedAddresses: [],
      errorCode: 'IP_BLOCKED',
      errorMessage: literalErr,
    };
  }

  let records: DnsAddressRecord[];
  try {
    records = await dnsLookup(hostname);
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      resolvedAddresses: [],
      errorCode: 'DNS_LOOKUP_FAILED',
      errorMessage: 'Could not resolve the submitted hostname safely.',
    };
  }

  if (!records || records.length === 0) {
    return {
      valid: false,
      normalizedUrl: null,
      resolvedAddresses: [],
      errorCode: 'DNS_EMPTY',
      errorMessage: 'Hostname did not resolve to any IP address.',
    };
  }

  const safeAddresses: string[] = [];
  for (const record of records) {
    const err = checkResolvedIpSafety(record.address);
    if (err) {
      return {
        valid: false,
        normalizedUrl: null,
        resolvedAddresses: [],
        errorCode: 'DNS_PRIVATE_IP_BLOCKED',
        errorMessage: `Hostname resolved to a blocked address. ${err}`,
      };
    }
    safeAddresses.push(record.address);
  }

  return {
    valid: true,
    normalizedUrl: null,
    resolvedAddresses: safeAddresses,
    errorCode: null,
    errorMessage: null,
  };
}

/**
 * Full pre-scan SSRF check: validates syntax/scheme/port/hostname AND resolves
 * all DNS records before allowing any scan request.
 */
export async function validatePublicTargetWithDns(
  inputUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<SafeTargetCheckResult> {
  const syntax: UrlValidationResult = validatePublicWebsiteUrl(inputUrl);
  if (!syntax.valid || !syntax.normalizedUrl) {
    return {
      valid: false,
      normalizedUrl: null,
      resolvedAddresses: [],
      errorCode: syntax.errorCode,
      errorMessage: syntax.errorMessage,
    };
  }

  const parsed = new URL(syntax.normalizedUrl);
  const dnsResult = await resolveAndValidatePublicHost(parsed.hostname, dnsLookup);
  if (!dnsResult.valid) {
    return dnsResult;
  }

  return {
    valid: true,
    normalizedUrl: syntax.normalizedUrl,
    resolvedAddresses: dnsResult.resolvedAddresses,
    errorCode: null,
    errorMessage: null,
  };
}

/**
 * Validates redirect hops manually so a public URL cannot bounce into private
 * networks, localhost, cloud metadata endpoints, or non-HTTP schemes.
 *
 * NOTE: The Next.js web layer delegates actual page rendering to Google
 * PageSpeed Insights (outbound ONLY to www.googleapis.com). Any future
 * Playwright/Lighthouse worker MUST additionally enforce OS/VPC egress
 * firewall rules blocking private/internal/metadata IP ranges and run in a
 * credential-free container to close the residual TOCTOU window between DNS
 * lookup and socket connect.
 */
export async function followRedirectsSafely(params: {
  startUrl: string;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  maxRedirects?: number;
  timeoutMs?: number;
}): Promise<{
  finalUrl: string;
  redirectChain: string[];
  statusCode: number;
}> {
  const fetchFn = params.fetchFn ?? fetch;
  const dnsLookup = params.dnsLookup ?? defaultDnsLookup;
  const maxRedirects = params.maxRedirects ?? 5;
  const timeoutMs = params.timeoutMs ?? 10_000;

  let currentUrl = params.startUrl;
  const visited = new Set<string>();
  const redirectChain: string[] = [];

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validatePublicTargetWithDns(currentUrl, dnsLookup);
    if (!check.valid || !check.normalizedUrl) {
      throw new SsrfBlockedError(
        check.errorCode ?? 'SSRF_BLOCKED',
        check.errorMessage ?? 'Target URL or redirect destination is blocked.'
      );
    }

    currentUrl = check.normalizedUrl;
    if (visited.has(currentUrl)) {
      throw new SsrfBlockedError('REDIRECT_LOOP', 'Redirect loop detected while validating URL.');
    }
    visited.add(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchFn(currentUrl, {
        method: 'HEAD',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'SitePilot-URL-Check/1.0' },
      });
    } catch {
      throw new SsrfBlockedError(
        'TARGET_UNREACHABLE',
        'Could not reach target URL within the safety timeout.'
      );
    } finally {
      clearTimeout(timer);
    }

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;

    if (!isRedirect) {
      return { finalUrl: currentUrl, redirectChain, statusCode: response.status };
    }

    const location = response.headers.get('location');
    if (!location) {
      throw new SsrfBlockedError(
        'REDIRECT_INVALID',
        'Target returned a redirect status without a Location header.'
      );
    }

    if (hop === maxRedirects) {
      throw new SsrfBlockedError(
        'REDIRECT_LIMIT_EXCEEDED',
        `Exceeded maximum allowed redirects (${maxRedirects}).`
      );
    }

    let nextUrl: string;
    try {
      nextUrl = new URL(location, currentUrl).toString();
    } catch {
      throw new SsrfBlockedError('REDIRECT_INVALID', 'Redirect Location header is not a valid URL.');
    }

    redirectChain.push(nextUrl);
    currentUrl = nextUrl;
  }

  throw new SsrfBlockedError('REDIRECT_LIMIT_EXCEEDED', 'Too many redirects.');
}

export class SsrfBlockedError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

/**
 * Reads a Fetch Response body as UTF-8 text while enforcing a strict byte limit
 * so oversized or malicious upstream responses cannot exhaust server memory.
 */
export async function readResponseWithByteLimit(
  response: Response,
  maxBytes: number
): Promise<string> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength) {
    const parsedLength = Number.parseInt(declaredLength, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}
