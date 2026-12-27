import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerConfig } from '@/lib/env/server';
import {
  AuthServiceUnavailableError,
  getFirebaseAdminAuth,
  verifyRequestUser,
} from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import {
  getProfileRepository,
  ProfileArchivedError,
  ProfileValidationError,
} from '@/lib/db/profile-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import {
  InvalidJsonBodyError,
  MAX_FIX_API_BODY_BYTES,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from '@/lib/security/request-body';

const sessionBodySchema = z
  .object({
    idToken: z.string().trim().min(20).max(8192),
  })
  .strict();

const FIVE_DAYS_SECONDS = 5 * 24 * 60 * 60;
const FIVE_DAYS_MS = FIVE_DAYS_SECONDS * 1000;
const RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60;
const MAX_FUTURE_CLOCK_SKEW_SECONDS = 60;

function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * Enforces same-origin/CSRF checks on cookie-mutating routes.
 * Strips any `Authorization` header so Bearer tokens cannot bypass Origin validation.
 */
function validateCookieRouteCsrf(request: Request) {
  const headersWithoutAuth = new Headers(request.headers);
  headersWithoutAuth.delete('authorization');
  const csrfRequest = new Request(request.url, {
    method: request.method,
    headers: headersWithoutAuth,
  });
  return validateSameOriginForCookiePost(csrfRequest);
}

function isRecentAuthTimeValid(authTime: unknown, nowSeconds: number): boolean {
  if (
    typeof authTime !== 'number' ||
    !Number.isFinite(authTime) ||
    !Number.isInteger(authTime) ||
    authTime <= 0
  ) {
    return false;
  }
  const ageSeconds = nowSeconds - authTime;
  return ageSeconds <= RECENT_AUTH_MAX_AGE_SECONDS && ageSeconds >= -MAX_FUTURE_CLOCK_SKEW_SECONDS;
}

function getSessionCookieOptions(maxAge: number) {
  const cfg = getServerConfig();
  return {
    name: cfg.sessionCookieName,
    options: {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: cfg.nodeEnv === 'production',
      path: '/',
      maxAge,
    },
  };
}

export async function GET(request: Request) {
  let user;
  try {
    user = await verifyRequestUser(request);
  } catch (err) {
    if (err instanceof AuthServiceUnavailableError) {
      return jsonNoStore(
        { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    return jsonNoStore(
      { error: { code: 'AUTH_ERROR', message: 'Unable to verify session.' } },
      { status: 500 }
    );
  }

  if (!user) {
    return jsonNoStore(
      { error: { code: 'UNAUTHORIZED', message: 'Not authenticated.' } },
      { status: 401 }
    );
  }

  try {
    const profileRepository = getProfileRepository();
    const profile = await profileRepository.findByIdForUser(user.uid);
    if (!profile) {
      return jsonNoStore(
        {
          error: {
            code: 'PROFILE_NOT_INITIALIZED',
            message: 'Authenticated user profile has not been initialized.',
          },
        },
        { status: 409 }
      );
    }
    if (profile.archivedAt !== null) {
      return jsonNoStore(
        {
          error: {
            code: 'ACCOUNT_ARCHIVED',
            message: 'This account has been archived and cannot be used.',
          },
        },
        { status: 403 }
      );
    }
    return jsonNoStore({ user, profile });
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      return jsonNoStore(
        { error: { code: 'DB_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    return jsonNoStore(
      {
        error: {
          code: 'DB_UNAVAILABLE',
          message: 'Profile service is temporarily unavailable.',
        },
      },
      { status: 503 }
    );
  }
}

export async function POST(request: Request) {
  // 1. CSRF / same-origin protection before reading the request body.
  //    Authorization headers must NEVER bypass Origin validation here.
  const csrf = validateCookieRouteCsrf(request);
  if (!csrf.allowed) {
    return jsonNoStore(
      {
        error: {
          code: 'CSRF_REJECTED',
          message: csrf.reason ?? 'Cross-origin session request rejected.',
        },
      },
      { status: 403 }
    );
  }

  // 2. Bounded JSON body read (16 KB limit).
  let body: unknown;
  try {
    body = await readBoundedJsonBody(request, MAX_FIX_API_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return jsonNoStore(
        { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } },
        { status: 413 }
      );
    }
    if (err instanceof InvalidJsonBodyError) {
      return jsonNoStore(
        { error: { code: 'INVALID_JSON', message: err.message } },
        { status: 400 }
      );
    }
    return jsonNoStore(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  // 3. Strict Zod validation.
  const parsed = sessionBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: { code: 'INVALID_INPUT', message: 'A valid Firebase ID token is required.' } },
      { status: 400 }
    );
  }

  // 4. Verify Firebase ID token with revocation checking.
  let adminAuth;
  try {
    adminAuth = getFirebaseAdminAuth();
  } catch (err) {
    if (err instanceof AuthServiceUnavailableError) {
      return jsonNoStore(
        { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    return jsonNoStore(
      { error: { code: 'AUTH_ERROR', message: 'Unable to initialize authentication service.' } },
      { status: 500 }
    );
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(parsed.data.idToken, true);
  } catch {
    return jsonNoStore(
      { error: { code: 'INVALID_TOKEN', message: 'Unable to verify authentication token.' } },
      { status: 401 }
    );
  }

  // 5. Require valid auth_time within 5 minutes (<= 60s future clock skew).
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!isRecentAuthTimeValid(decoded.auth_time, nowSeconds)) {
    return jsonNoStore(
      {
        error: {
          code: 'RECENT_AUTH_REQUIRED',
          message: 'Recent sign-in is required to establish a session. Please sign in again.',
        },
      },
      { status: 401 }
    );
  }

  // 6. Bootstrap PostgreSQL profile BEFORE creating any session cookie.
  let profile;
  try {
    const profileRepository = getProfileRepository();
    profile = await profileRepository.ensureProfile({
      userId: decoded.uid,
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
    });
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      return jsonNoStore(
        { error: { code: 'DB_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    if (err instanceof ProfileArchivedError) {
      return jsonNoStore(
        { error: { code: 'ACCOUNT_ARCHIVED', message: err.safeMessage } },
        { status: 403 }
      );
    }
    if (err instanceof ProfileValidationError) {
      return jsonNoStore(
        { error: { code: 'INVALID_INPUT', message: err.safeMessage } },
        { status: 400 }
      );
    }
    if (err instanceof InvalidTransactionUserError) {
      return jsonNoStore(
        {
          error: {
            code: 'INVALID_TOKEN',
            message: 'Unable to verify authentication token identity.',
          },
        },
        { status: 401 }
      );
    }
    return jsonNoStore(
      {
        error: {
          code: 'DB_UNAVAILABLE',
          message: 'Profile service is temporarily unavailable.',
        },
      },
      { status: 503 }
    );
  }

  // 7. Create Firebase session cookie only after profile bootstrap succeeds.
  let sessionCookie: string;
  try {
    sessionCookie = await adminAuth.createSessionCookie(parsed.data.idToken, {
      expiresIn: FIVE_DAYS_MS,
    });
  } catch {
    return jsonNoStore(
      { error: { code: 'INVALID_TOKEN', message: 'Unable to create authentication session.' } },
      { status: 401 }
    );
  }

  const response = jsonNoStore({
    user: {
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: Boolean(decoded.email_verified),
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
    },
    profile,
  });

  const cookie = getSessionCookieOptions(FIVE_DAYS_SECONDS);
  response.cookies.set(cookie.name, sessionCookie, cookie.options);
  return response;
}

export async function DELETE(request: Request) {
  const csrf = validateCookieRouteCsrf(request);
  if (!csrf.allowed) {
    return jsonNoStore(
      {
        error: {
          code: 'CSRF_REJECTED',
          message: csrf.reason ?? 'Cross-origin logout request rejected.',
        },
      },
      { status: 403 }
    );
  }

  // Normal logout clears only the current browser session cookie.
  // It NEVER revokes Firebase refresh tokens or archives the user profile.
  const response = jsonNoStore({ ok: true });
  const cookie = getSessionCookieOptions(0);
  response.cookies.set(cookie.name, '', cookie.options);
  return response;
}
