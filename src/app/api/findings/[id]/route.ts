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
      { error: { code: 'INVALID_ID', message: 'Invalid finding identifier.' } },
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
    const finding = await repo.findFindingByIdForUser(id, user.uid);
    if (!finding) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Finding not found.' } },
        { status: 404 }
      );
    }

    return NextResponse.json({ finding });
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to load finding evidence.' } },
      { status: 500 }
    );
  }
}
