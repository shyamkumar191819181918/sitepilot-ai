import { NextResponse } from 'next/server';
import { verifyRequestUser } from '@/lib/firebase/admin';
import { getFixProposalRepository } from '@/lib/db/fix-repository';
import { getServerConfig } from '@/lib/env/server';
import { FixProposalService } from '@/lib/fixes/fix-service';
import { mapFixRouteError } from '@/lib/fixes/route-errors';
import { fixProposalStatusFilterSchema } from '@/lib/validation/schemas';
import type { FixProposalStatus } from '@/types/domain';

export async function GET(request: Request) {
  const rawStatus = new URL(request.url).searchParams.get('status');
  let statusFilter: FixProposalStatus | undefined;
  if (rawStatus !== null) {
    const parsedStatus = fixProposalStatusFilterSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid proposal status filter.' } },
        { status: 400 }
      );
    }
    statusFilter = parsedStatus.data;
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

    const proposals = await service.listProposals({
      userId: user.uid,
      status: statusFilter,
    });

    return NextResponse.json({ proposals });
  } catch (err) {
    return mapFixRouteError(err, 'Failed to load fix proposals.');
  }
}
