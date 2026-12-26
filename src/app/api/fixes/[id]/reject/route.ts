import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyRequestUser } from '@/lib/firebase/admin';
import { getFixProposalRepository } from '@/lib/db/fix-repository';
import { getServerConfig } from '@/lib/env/server';
import { FixProposalService } from '@/lib/fixes/fix-service';
import { mapFixRouteError } from '@/lib/fixes/route-errors';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import { fixReviewBurstLimiter } from '@/lib/security/rate-limiter';
import { MAX_FIX_API_BODY_BYTES, readBoundedJsonBody } from '@/lib/security/request-body';
import { rejectFixRequestSchema } from '@/lib/validation/schemas';

const uuidSchema = z.string().uuid();

export async function POST(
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

  // 1. CSRF / Origin validation
  const csrf = validateSameOriginForCookiePost(request);
  if (!csrf.allowed) {
    return NextResponse.json(
      {
        error: {
          code: 'CSRF_ORIGIN_INVALID',
          message: csrf.reason ?? 'Cross-origin request rejected.',
        },
      },
      { status: 403 }
    );
  }

  try {
    // 2. Authentication
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
        { status: 401 }
      );
    }

    // 3. Burst-rate limiting
    const burst = fixReviewBurstLimiter.check(user.uid);
    if (!burst.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many review requests. Please wait ${burst.retryAfterSeconds} second(s) and try again.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(burst.retryAfterSeconds) },
        }
      );
    }

    // 4-5. Bounded streaming body read + JSON parse
    const body = await readBoundedJsonBody(request, MAX_FIX_API_BODY_BYTES);

    // 6. Strict Zod validation
    const parsed = rejectFixRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid rejection payload.',
          },
        },
        { status: 400 }
      );
    }

    // 7. Business logic (no AI provider constructed or required)
    const cfg = getServerConfig();
    const fixRepo = getFixProposalRepository();
    const service = new FixProposalService({
      repository: fixRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const result = await service.rejectProposal({
      userId: user.uid,
      proposalId: id,
      expectedPatchHash: parsed.data.expectedPatchHash,
      expectedVersion: parsed.data.expectedVersion,
      comment: parsed.data.comment,
      revoke: parsed.data.revoke,
      confirmed: parsed.data.confirmed,
    });
    if (!result) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Fix proposal not found.' } },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    return mapFixRouteError(err, 'Failed to reject fix proposal.');
  }
}
