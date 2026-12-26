import 'server-only';

export interface CsrfCheckResult {
  allowed: boolean;
  reason?: string;
}

function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF defense-in-depth for cookie-authenticated POST endpoints.
 *
 * Policy:
 * - Requests carrying an explicit `Authorization: Bearer <token>` header are
 *   exempt from browser Origin enforcement so non-browser/API clients continue to work.
 * - Cookie-authenticated POST requests (no Bearer header) MUST include an
 *   `Origin` header matching either the request URL origin or the configured
 *   `NEXT_PUBLIC_APP_URL` origin. Missing or cross-origin headers are rejected.
 */
export function validateSameOriginForCookiePost(
  request: Request,
  configuredAppUrl: string | null = process.env.NEXT_PUBLIC_APP_URL ?? null
): CsrfCheckResult {
  const authHeader = request.headers.get('authorization') ?? '';
  if (authHeader.startsWith('Bearer ') && authHeader.slice('Bearer '.length).trim().length > 0) {
    return { allowed: true };
  }

  const originHeader = request.headers.get('origin');
  if (!originHeader) {
    return {
      allowed: false,
      reason: 'Missing Origin header on cookie-authenticated POST request.',
    };
  }

  const requestOrigin = normalizeOrigin(originHeader);
  if (!requestOrigin) {
    return {
      allowed: false,
      reason: 'Malformed Origin header on cookie-authenticated POST request.',
    };
  }

  const allowedOrigins = new Set<string>();
  const urlOrigin = normalizeOrigin(request.url);
  if (urlOrigin) allowedOrigins.add(urlOrigin);
  const envOrigin = normalizeOrigin(configuredAppUrl);
  if (envOrigin) allowedOrigins.add(envOrigin);

  if (!allowedOrigins.has(requestOrigin)) {
    return {
      allowed: false,
      reason: 'Cross-origin cookie-authenticated POST request rejected.',
    };
  }

  return { allowed: true };
}
