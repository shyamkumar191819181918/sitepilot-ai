import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';
import { getAIExplanationRepository } from '@/lib/db/ai-repository';
import { getConfiguredAIApiKey, getServerConfig } from '@/lib/env/server';
import { createAIProviderAdapter } from '@/lib/ai/provider-adapter';
import { AIExplanationService, AIQuotaExceededError } from '@/lib/ai/explanation-service';
import { AIProviderError } from '@/lib/ai/types';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import { aiExplainBurstLimiter } from '@/lib/security/rate-limiter';
import { explainFindingRequestSchema } from '@/lib/validation/schemas';
import type { InterfaceMode } from '@/types/domain';

const uuidSchema = z.string().uuid();
const modeQuerySchema = z.enum(['simple', 'developer']);

function mapKnownErrors(err: unknown, fallbackMessage: string) {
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
  if (err instanceof AIQuotaExceededError) {
    return NextResponse.json(
      {
        error: {
          code: 'AI_QUOTA_EXCEEDED',
          message: err.message,
          details: { used: err.used, limit: err.limit },
        },
      },
      { status: 429 }
    );
  }
  if (err instanceof AIProviderError) {
    const status =
      err.code === 'AI_QUOTA_EXCEEDED'
        ? 429
        : err.code === 'AI_NOT_CONFIGURED' ||
            err.code === 'AI_PROVIDER_UNSUPPORTED' ||
            err.code === 'AI_MODEL_UNAVAILABLE'
          ? 503
          : 502;
    return NextResponse.json(
      { error: { code: err.code, message: err.safeMessage } },
      { status }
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
      { error: { code: 'INVALID_ID', message: 'Invalid finding identifier.' } },
      { status: 400 }
    );
  }

  const url = new URL(request.url);
  const rawMode = url.searchParams.get('mode');
  let mode: InterfaceMode | undefined;
  if (rawMode !== null) {
    const parsedMode = modeQuerySchema.safeParse(rawMode);
    if (!parsedMode.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Mode must be "simple" or "developer".' } },
        { status: 400 }
      );
    }
    mode = parsedMode.data;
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
    const aiRepo = getAIExplanationRepository();
    const adapter = createAIProviderAdapter({
      provider: cfg.aiProvider,
      apiKey: getConfiguredAIApiKey(),
      apiKeyConfigured: cfg.aiApiKeyConfigured,
      model: cfg.aiModel,
      timeoutMs: cfg.aiRequestTimeoutMs,
      enableRuleFallback: true,
    });
    const service = new AIExplanationService({
      adapter,
      repository: aiRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const latest = await service.getLatestExplanation({
      userId: user.uid,
      findingId: finding.id,
      mode,
    });

    return NextResponse.json(latest);
  } catch (err) {
    return mapKnownErrors(err, 'Failed to load AI explanation.');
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

  let body: unknown = {};
  try {
    const text = await request.text();
    body = text.trim() ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = explainFindingRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid explanation request.',
        },
      },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to request an AI explanation.' } },
        { status: 401 }
      );
    }

    const burst = aiExplainBurstLimiter.check(user.uid);
    if (!burst.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many explanation requests. Please wait ${burst.retryAfterSeconds} second(s) and try again.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(burst.retryAfterSeconds) },
        }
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
    const aiRepo = getAIExplanationRepository();
    const adapter = createAIProviderAdapter({
      provider: cfg.aiProvider,
      apiKey: getConfiguredAIApiKey(),
      apiKeyConfigured: cfg.aiApiKeyConfigured,
      model: cfg.aiModel,
      timeoutMs: cfg.aiRequestTimeoutMs,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const service = new AIExplanationService({
      adapter,
      repository: aiRepo,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
      enableRuleFallback: cfg.aiEnableRuleFallback,
    });

    const result = await service.explainFinding({
      userId: user.uid,
      finding,
      mode: parsed.data.mode,
      forceRefresh: parsed.data.forceRefresh,
    });

    return NextResponse.json(result);
  } catch (err) {
    return mapKnownErrors(err, 'Failed to generate AI explanation.');
  }
}
