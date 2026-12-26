import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';

const uuidSchema = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'INVALID_ID', message: 'Invalid scan identifier.' } },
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

    const repo = getScanRepository();
    const report = await repo.findScanReportByIdForUser(id, user.uid);
    if (!report) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Scan report not found.' } },
        { status: 404 }
      );
    }

    return NextResponse.json(report);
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to load scan report.' } },
      { status: 500 }
    );
  }
}
