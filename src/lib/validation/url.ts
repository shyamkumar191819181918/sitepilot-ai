/**
 * SSRF-safe public URL validation (Stage 1: syntax, scheme, port, hostname,
 * and literal IP range checks).
 *
 * IMPORTANT: Before performing any outbound fetch in Stage 2, the scanner
 * worker MUST additionally resolve DNS, validate every returned A/AAAA record
 * against these same blocked ranges, and revalidate every redirect target to
 * guard against DNS rebinding and TOCTOU attacks.
 */

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.invalid'];

export function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

export function isBlockedIpv4(octets: number[]): string | null {
  const [a = 0, b = 0, c = 0] = octets;

  if (a === 0) return 'Unspecified/this-network IPv4 address (0.0.0.0/8) is blocked.';
  if (a === 10) return 'Private RFC1918 IPv4 address (10.0.0.0/8) is blocked.';
  if (a === 100 && b >= 64 && b <= 127) {
    return 'Carrier-grade NAT IPv4 address (100.64.0.0/10) is blocked.';
  }
  if (a === 127) return 'Loopback IPv4 address (127.0.0.0/8) is blocked.';
  if (a === 169 && b === 254) {
    return 'Link-local / cloud metadata IPv4 address (169.254.0.0/16) is blocked.';
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return 'Private RFC1918 IPv4 address (172.16.0.0/12) is blocked.';
  }
  if (a === 192 && b === 0 && c === 0) {
    return 'IETF protocol assignment IPv4 address (192.0.0.0/24) is blocked.';
  }
  if (a === 192 && b === 0 && c === 2) {
    return 'Documentation IPv4 address (192.0.2.0/24) is blocked.';
  }
  if (a === 192 && b === 168) {
    return 'Private RFC1918 IPv4 address (192.168.0.0/16) is blocked.';
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return 'Benchmarking IPv4 address (198.18.0.0/15) is blocked.';
  }
  if (a === 198 && b === 51 && c === 100) {
    return 'Documentation IPv4 address (198.51.100.0/24) is blocked.';
  }
  if (a === 203 && b === 0 && c === 113) {
    return 'Documentation IPv4 address (203.0.113.0/24) is blocked.';
  }
  if (a >= 224) return 'Multicast or reserved IPv4 address (224.0.0.0/4+) is blocked.';

  return null;
}

export function isBlockedIpv6(rawHost: string): string | null {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return null;

  if (host === '::' || host === '0:0:0:0:0:0:0:0') {
    return 'Unspecified IPv6 address (::) is blocked.';
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return 'Loopback IPv6 address (::1) is blocked.';
  }
  // IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const tail = host.slice('::ffff:'.length);
    const dotted = parseIpv4(tail);
    if (dotted) {
      return isBlockedIpv4(dotted) ?? 'IPv4-mapped IPv6 literal addresses are blocked.';
    }
    return 'IPv4-mapped IPv6 literal addresses are blocked.';
  }
  // Unique Local Addresses fc00::/7
  if (/^(fc|fd)[0-9a-f]{2}:/.test(host) || /^f[cd][0-9a-f]{0,2}:/.test(host)) {
    return 'Private unique-local IPv6 address (fc00::/7) is blocked.';
  }
  // Link-local fe80::/10
  if (/^fe[89ab][0-9a-f]:/.test(host)) {
    return 'Link-local IPv6 address (fe80::/10) is blocked.';
  }
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/.test(host)) {
    return 'Multicast IPv6 address (ff00::/8) is blocked.';
  }

  return null;
}

export function validatePublicWebsiteUrl(input: string): UrlValidationResult {
  const trimmed = input.trim();

  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'URL_EMPTY',
      errorMessage: 'Please enter a website URL.',
    };
  }

  if (trimmed.length > 2048) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'URL_TOO_LONG',
      errorMessage: 'URL must be 2,048 characters or fewer.',
    };
  }

  // Only allow explicit http/https or bare domain input (defaulting bare domain to https://)
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'URL_INVALID',
      errorMessage: 'Enter a valid public URL (for example, https://example.com).',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'SCHEME_BLOCKED',
      errorMessage: 'Only http:// and https:// public website URLs are permitted.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'CREDENTIALS_BLOCKED',
      errorMessage: 'URLs containing embedded usernames or passwords are not permitted.',
    };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'PORT_BLOCKED',
      errorMessage: 'Only standard web ports (80 and 443) are permitted.',
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'HOST_EMPTY',
      errorMessage: 'URL must include a valid public domain name.',
    };
  }

  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'HOST_BLOCKED',
      errorMessage: 'Local, internal, and cloud metadata hostnames are not permitted.',
    };
  }

  if (BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'HOST_BLOCKED',
      errorMessage: 'Internal or reserved domain suffixes are not permitted.',
    };
  }

  // Reject integer / octal / hex single-label IP encodings (e.g. 2130706433, 0x7f000001)
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'IP_BLOCKED',
      errorMessage: 'Numeric IP encodings are not permitted.',
    };
  }

  const ipv6Err = isBlockedIpv6(hostname);
  if (ipv6Err) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'IP_BLOCKED',
      errorMessage: ipv6Err,
    };
  }

  const ipv4 = parseIpv4(hostname);
  if (ipv4) {
    const ipv4Err = isBlockedIpv4(ipv4);
    if (ipv4Err) {
      return {
        valid: false,
        normalizedUrl: null,
        errorCode: 'IP_BLOCKED',
        errorMessage: ipv4Err,
      };
    }
  } else if (!hostname.includes('.')) {
    return {
      valid: false,
      normalizedUrl: null,
      errorCode: 'HOST_INVALID',
      errorMessage: 'Enter a fully qualified public domain name (for example, example.com).',
    };
  }

  // Strip fragment identifier for canonical storage
  parsed.hash = '';

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    errorCode: null,
    errorMessage: null,
  };
}
