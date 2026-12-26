import 'server-only';

import { NextResponse } from 'next/server';
import { AIQuotaExceededError } from '@/lib/ai/explanation-service';
import { AIProviderError } from '@/lib/ai/types';
import { FixConflictError } from '@/lib/db/fix-repository';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { AuthServiceUnavailableError } from '@/lib/firebase/admin';
import { InvalidJsonBodyError, PayloadTooLargeError } from '@/lib/security/request-body';

export function mapFixRouteError(err: unknown, fallbackMessage: string) {
  if (err instanceof PayloadTooLargeError) {
    return NextResponse.json(
      { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } },
      { status: 413 }
    );
  }
  if (err instanceof InvalidJsonBodyError) {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: err.message } },
      { status: 400 }
    );
  }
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
  if (err instanceof FixConflictError) {
    const status =
      err.code === 'REVOKE_CONFIRMATION_REQUIRED' || err.code === 'REASON_REQUIRED'
        ? 400
        : 409;
    return NextResponse.json(
      { error: { code: err.code, message: err.safeMessage } },
      { status }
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
