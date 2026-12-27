import { NextResponse } from 'next/server';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseOperationError } from '@/lib/db/errors';
import { ProfileArchivedError, ProfileNotFoundError } from '@/lib/db/profile-repository';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import {
  SiteArchivedError,
  SiteConflictError,
  SiteValidationError,
} from '@/lib/db/site-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import {
  InvalidJsonBodyError,
  MAX_FIX_API_BODY_BYTES,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from '@/lib/security/request-body';
import { createSiteSchema } from '@/lib/validation/schemas';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function handleSiteError(err: unknown): NextResponse {
  if (err instanceof AuthServiceUnavailableError) {
    return jsonNoStore(
      { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
      { status: 503 }
    );
  }
  if (err instanceof InvalidTransactionUserError) {
    return jsonNoStore(
      { error: { code: 'INVALID_TOKEN', message: 'Unable to verify authentication token identity.' } },
      { status: 401 }
    );
  }
  if (err instanceof ProfileArchivedError) {
    return jsonNoStore(
      { error: { code: 'ACCOUNT_ARCHIVED', message: err.safeMessage } },
      { status: 403 }
    );
  }
  if (err instanceof ProfileNotFoundError) {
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
  if (err instanceof SiteArchivedError) {
    return jsonNoStore(
      { error: { code: 'SITE_ARCHIVED', message: err.safeMessage } },
      { status: 409 }
    );
  }
  if (err instanceof SiteConflictError) {
    return jsonNoStore(
      { error: { code: 'SITE_ALREADY_EXISTS', message: err.safeMessage } },
      { status: 409 }
    );
  }
  if (err instanceof SiteValidationError) {
    return jsonNoStore(
      { error: { code: err.code, message: err.safeMessage } },
      { status: 400 }
    );
  }
  if (err instanceof DatabaseNotConfiguredError) {
    return jsonNoStore(
      { error: { code: 'DB_NOT_CONFIGURED', message: err.message } },
      { status: 503 }
    );
  }
  if (err instanceof DatabaseOperationError) {
    if (err.code === 'UNIQUE_CONFLICT') {
      return jsonNoStore(
        { error: { code: 'UNIQUE_CONFLICT', message: err.safeMessage } },
        { status: 409 }
      );
    }
    if (err.code === 'FOREIGN_KEY_CONFLICT') {
      return jsonNoStore(
        { error: { code: 'FOREIGN_KEY_CONFLICT', message: err.safeMessage } },
        { status: 409 }
      );
    }
    if (err.code === 'CHECK_VIOLATION') {
      return jsonNoStore(
        { error: { code: 'VALIDATION_ERROR', message: err.safeMessage } },
        { status: 400 }
      );
    }
    if (err.code === 'INVALID_INPUT_SYNTAX') {
      return jsonNoStore(
        { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
        { status: 400 }
      );
    }
    if (err.code === 'SERIALIZATION_FAILURE' || err.code === 'DEADLOCK_DETECTED') {
      return jsonNoStore(
        { error: { code: 'CONCURRENT_CONFLICT', message: err.safeMessage } },
        { status: 409 }
      );
    }
    return jsonNoStore(
      { error: { code: 'DB_UNAVAILABLE', message: 'Website project service is temporarily unavailable.' } },
      { status: 503 }
    );
  }
  return jsonNoStore(
    { error: { code: 'DB_UNAVAILABLE', message: 'Website project service is temporarily unavailable.' } },
    { status: 503 }
  );
}

export async function GET(request: Request) {
  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return jsonNoStore(
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to view your website projects.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const sites = await repo.listByUser(user.uid);
    return jsonNoStore({ sites });
  } catch (err) {
    return handleSiteError(err);
  }
}

export async function POST(request: Request) {
  // 1. Authenticate before reading the request body.
  let user;
  try {
    user = await verifyRequestUser(request);
  } catch (err) {
    return handleSiteError(err);
  }

  if (!user) {
    return jsonNoStore(
      { error: { code: 'UNAUTHORIZED', message: 'Sign in to add a website project.' } },
      { status: 401 }
    );
  }

  // 2. Enforce same-origin CSRF protection for cookie-authenticated mutations
  //    before reading the request body.
  const csrf = validateSameOriginForCookiePost(request);
  if (!csrf.allowed) {
    return jsonNoStore(
      {
        error: {
          code: 'CSRF_REJECTED',
          message: csrf.reason ?? 'Cross-origin request rejected.',
        },
      },
      { status: 403 }
    );
  }

  // 3. Read bounded JSON body (16 KB max).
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

  // 4. Strict Zod validation + SSRF-safe public URL validation.
  const parsed = createSiteSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid website project input.',
        },
      },
      { status: 400 }
    );
  }

  const urlCheck = validatePublicWebsiteUrl(parsed.data.url);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return jsonNoStore(
      {
        error: {
          code: urlCheck.errorCode ?? 'URL_INVALID',
          message: urlCheck.errorMessage ?? 'Invalid public URL.',
        },
      },
      { status: 400 }
    );
  }

  // 5. Persist using verified UID only.
  try {
    const repo = getSiteRepository();
    const site = await repo.createForUser({
      userId: user.uid,
      name: parsed.data.name,
      canonicalUrl: urlCheck.normalizedUrl,
    });
    return jsonNoStore({ site }, { status: 201 });
  } catch (err) {
    return handleSiteError(err);
  }
}
