import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyRequestUser } from '@/lib/firebase/admin';
import { getFixProposalRepository } from '@/lib/db/fix-repository';
import { getServerConfig } from '@/lib/env/server';
import { FixProposalService } from '@/lib/fixes/fix-service';
import { mapFixRouteError } from '@/lib/fixes/route-errors';

const uuidSchema = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'INVALID_ID', message: 'Invalid fix proposal identifier.' } },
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

    const cfg = getServerConfig();
    const fixRepo = getFixProposalRepository();
    const service = new FixProposalService({
      repository: fixRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const bundle = await service.getProposalBundle({ userId: user.uid, proposalId: id });
    if (!bundle) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Fix proposal not found.' } },
        { status: 404 }
      );
    }

    return NextResponse.json(bundle);
  } catch (err) {
    return mapFixRouteError(err, 'Failed to load fix proposal.');
  }
}
