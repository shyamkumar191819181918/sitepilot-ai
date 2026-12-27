import { NextResponse } from 'next/server';
import { z } from 'zod';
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
import { updateSiteSchema } from '@/lib/validation/schemas';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

const uuidSchema = z.string().uuid();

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

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonNoStore(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return jsonNoStore(
        { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const site = await repo.findByIdForUser(id, user.uid);
    if (!site) {
      return jsonNoStore(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return jsonNoStore({ site });
  } catch (err) {
    return handleSiteError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonNoStore(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  // 1. Authenticate before reading the request body.
  let user;
  try {
    user = await verifyRequestUser(request);
  } catch (err) {
    return handleSiteError(err);
  }

  if (!user) {
    return jsonNoStore(
      { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
      { status: 401 }
    );
  }

  // 2. Enforce cookie CSRF protection before reading the request body.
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

  // 4. Strict Zod validation + optional URL normalization.
  const parsed = updateSiteSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid update payload.',
        },
      },
      { status: 400 }
    );
  }

  let canonicalUrl: string | undefined;
  if (parsed.data.url !== undefined) {
    const check = validatePublicWebsiteUrl(parsed.data.url);
    if (!check.valid || !check.normalizedUrl) {
      return jsonNoStore(
        {
          error: {
            code: check.errorCode ?? 'URL_INVALID',
            message: check.errorMessage ?? 'Invalid public URL.',
          },
        },
        { status: 400 }
      );
    }
    canonicalUrl = check.normalizedUrl;
  }

  // 5. Perform owner-scoped update.
  try {
    const repo = getSiteRepository();
    const updated = await repo.updateForUser({
      siteId: id,
      userId: user.uid,
      name: parsed.data.name,
      canonicalUrl,
    });
    if (!updated) {
      return jsonNoStore(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return jsonNoStore({ site: updated });
  } catch (err) {
    return handleSiteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonNoStore(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  // 1. Authenticate first.
  let user;
  try {
    user = await verifyRequestUser(request);
  } catch (err) {
    return handleSiteError(err);
  }

  if (!user) {
    return jsonNoStore(
      { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
      { status: 401 }
    );
  }

  // 2. Enforce cookie CSRF protection.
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

  // 3. Soft archive only — never permanently delete sites or scan history.
  try {
    const repo = getSiteRepository();
    const archived = await repo.archiveForUser(id, user.uid);
    if (!archived) {
      return jsonNoStore(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return jsonNoStore({ ok: true });
  } catch (err) {
    return handleSiteError(err);
  }
}
