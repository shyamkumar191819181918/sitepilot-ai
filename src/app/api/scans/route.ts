import { NextResponse } from 'next/server';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';
import { getServerConfig } from '@/lib/env/server';
import { PageSpeedInsightsAdapter } from '@/lib/scanner/pagespeed-adapter';
import { QuotaExceededError, ScanOrchestrator } from '@/lib/scanner/orchestrator';
import { ScanFailureError } from '@/lib/scanner/types';
import { createScanSchema } from '@/lib/validation/schemas';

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

  const parsed = createScanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid scan request.',
        },
      },
      { status: 400 }
    );
  }

  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Sign in to run a website scan.' } },
        { status: 401 }
      );
    }

    const siteRepo = getSiteRepository();
    const site = await siteRepo.findByIdForUser(parsed.data.siteId, user.uid);
    if (!site) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Website project not found.' } },
        { status: 404 }
      );
    }

    const cfg = getServerConfig();
    const scanRepo = getScanRepository();
    const adapter = new PageSpeedInsightsAdapter({
      apiKey: process.env.PAGESPEED_INSIGHTS_API_KEY?.trim() || null,
      timeoutMs: cfg.scanTimeoutMs,
      maxResponseBytes: cfg.scanMaxResponseBytes,
    });

    const orchestrator = new ScanOrchestrator({
      scanner: adapter,
      repository: scanRepo,
      maxScansPerUserPerDay: cfg.maxScansPerUserPerDay,
    });

    const batch = await orchestrator.runScan({
      userId: user.uid,
      siteId: site.id,
      submittedUrl: parsed.data.url,
      deviceSelection: parsed.data.deviceProfile,
    });

    return NextResponse.json(batch, { status: 201 });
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
    if (err instanceof QuotaExceededError) {
      return NextResponse.json(
        {
          error: {
            code: 'QUOTA_EXCEEDED',
            message: err.message,
            details: { used: err.used, limit: err.limit },
          },
        },
        { status: 429 }
      );
    }
    if (err instanceof ScanFailureError) {
      return NextResponse.json(
        { error: { code: err.code, message: err.safeMessage } },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Unable to start website scan.' } },
      { status: 500 }
    );
  }
}
