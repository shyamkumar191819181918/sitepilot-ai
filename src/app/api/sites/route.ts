import { NextResponse } from 'next/server';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import { createSiteSchema } from '@/lib/validation/schemas';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

export async function GET(request: Request) {
  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to view your website projects.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const sites = await repo.listByUser(user.uid);
    return NextResponse.json({ sites });
  } catch (err) {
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to load website projects.' } },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = createSiteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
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
    return NextResponse.json(
      {
        error: {
          code: urlCheck.errorCode ?? 'URL_INVALID',
          message: urlCheck.errorMessage ?? 'Invalid public URL.',
        },
      },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to add a website project.' } },
        { status: 401 }
      );
    }

    const repo = getSiteRepository();
    const site = await repo.createForUser({
      userId: user.uid,
      name: parsed.data.name,
      canonicalUrl: urlCheck.normalizedUrl,
    });
    return NextResponse.json({ site }, { status: 201 });
  } catch (err) {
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to create website project.' } },
      { status: 500 }
    );
  }
}
