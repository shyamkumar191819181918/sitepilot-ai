import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';

const uuidSchema = z.string().uuid();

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

    const siteRepo = getSiteRepository();
    const site = await siteRepo.findByIdForUser(id, user.uid);
    if (!site) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }

    const scanRepo = getScanRepository();
    const scans = await scanRepo.listScansBySiteForUser(site.id, user.uid);
    return NextResponse.json({ site, scans });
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to load scan history.' } },
      { status: 500 }
    );
  }
}
