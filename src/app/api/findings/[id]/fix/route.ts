import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyRequestUser } from '@/lib/firebase/admin';
import { getScanRepository } from '@/lib/db/scan-repository';
import { getFixProposalRepository } from '@/lib/db/fix-repository';
import { getConfiguredAIApiKey, getServerConfig } from '@/lib/env/server';
import { createAIProviderAdapter } from '@/lib/ai/provider-adapter';
import { FixProposalService } from '@/lib/fixes/fix-service';
import { mapFixRouteError } from '@/lib/fixes/route-errors';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import { fixGenerateBurstLimiter } from '@/lib/security/rate-limiter';
import { MAX_FIX_API_BODY_BYTES, readBoundedJsonBody } from '@/lib/security/request-body';
import {
  createFixProposalRequestSchema,
  fixProposalStatusFilterSchema,
} from '@/lib/validation/schemas';
import type { FixProposalStatus } from '@/types/domain';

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

    const scanRepo = getScanRepository();
    const finding = await scanRepo.findFindingByIdForUser(id, user.uid);
    if (!finding) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Finding not found.' } },
        { status: 404 }
      );
    }

    const cfg = getServerConfig();
    const fixRepo = getFixProposalRepository();
    const service = new FixProposalService({
      repository: fixRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const proposals = await service.listProposalsByFinding({
      userId: user.uid,
      findingId: finding.id,
      status: statusFilter,
    });

    return NextResponse.json({ proposals });
  } catch (err) {
    return mapFixRouteError(err, 'Failed to load fix proposals for this finding.');
  }
}

export async function POST(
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
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to create a fix proposal.' } },
        { status: 401 }
      );
    }

    // 3. Burst-rate limiting
    const burst = fixGenerateBurstLimiter.check(user.uid);
    if (!burst.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many fix proposal requests. Please wait ${burst.retryAfterSeconds} second(s) and try again.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(burst.retryAfterSeconds) },
        }
      );
    }

    // 4-5. Bounded streaming body read + JSON parse
    const body = await readBoundedJsonBody(request, MAX_FIX_API_BODY_BYTES, {
      allowEmpty: true,
    });

    // 6. Strict Zod validation
    const parsed = createFixProposalRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid fix proposal request.',
          },
        },
        { status: 400 }
      );
    }

    // 7. Business logic (only POST /api/findings/:id/fix constructs an AI adapter)
    const scanRepo = getScanRepository();
    const finding = await scanRepo.findFindingByIdForUser(id, user.uid);
    if (!finding) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Finding not found.' } },
        { status: 404 }
      );
    }

    const cfg = getServerConfig();
    const fixRepo = getFixProposalRepository();
    const adapter = createAIProviderAdapter({
      provider: cfg.aiProvider,
      apiKey: getConfiguredAIApiKey(),
      apiKeyConfigured: cfg.aiApiKeyConfigured,
      model: cfg.aiModel,
      timeoutMs: cfg.aiRequestTimeoutMs,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });
    const service = new FixProposalService({
      adapter,
      repository: fixRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const result = await service.generateProposal({
      userId: user.uid,
      finding,
      mode: parsed.data.mode,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return mapFixRouteError(err, 'Failed to generate fix proposal.');
  }
}
