import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseOperationError } from '@/lib/db/errors';
import { ProfileArchivedError, ProfileNotFoundError } from '@/lib/db/profile-repository';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';
import { SiteValidationError } from '@/lib/db/site-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';

const uuidSchema = z.string().uuid();

function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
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

    const siteRepo = getSiteRepository();
    const site = await siteRepo.findByIdForUser(id, user.uid);
    if (!site) {
      return jsonNoStore(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }

    const scanRepo = getScanRepository();
    const scans = await scanRepo.listScansBySiteForUser(site.id, user.uid);
    return jsonNoStore({ site, scans });
  } catch (err) {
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
    if (err instanceof DatabaseOperationError && err.code === 'INVALID_INPUT_SYNTAX') {
      return jsonNoStore(
        { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
        { status: 400 }
      );
    }
    return jsonNoStore(
      { error: { code: 'DB_UNAVAILABLE', message: 'Failed to load scan history.' } },
      { status: 503 }
    );
  }
}
