import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import { updateSiteSchema } from '@/lib/validation/schemas';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

const uuidSchema = z.string().uuid();

function handleKnownError(err: unknown, fallbackMessage: string) {
  if (err instanceof AuthServiceUnavailableError) {
    return NextResponse.json(
      { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
      { status: 503 }
    );
  }
  if (err instanceof DatabaseNotConfiguredError) {
    return NextResponse.json(
      { error: { code: 'DB_NOT_CONFIGURED', message: err.message } },
      { status: 503 }
    );
  }
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: fallbackMessage } },
    { status: 500 }
  );
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const site = await repo.findByIdForUser(id, user.uid);
    if (!site) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return NextResponse.json({ site });
  } catch (err) {
    return handleKnownError(err, 'Failed to load website project.');
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = updateSiteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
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
      return NextResponse.json(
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

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const updated = await repo.updateForUser({
      siteId: id,
      userId: user.uid,
      name: parsed.data.name,
      canonicalUrl,
    });
    if (!updated) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return NextResponse.json({ site: updated });
  } catch (err) {
    return handleKnownError(err, 'Failed to update website project.');
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'INVALID_ID', message: 'Invalid website project identifier.' } },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const deleted = await repo.deleteForUser(id, user.uid);
    if (!deleted) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleKnownError(err, 'Failed to delete website project.');
  }
}
