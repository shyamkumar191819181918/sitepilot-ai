import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthServiceUnavailableError, verifyRequestUser } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { getScanRepository } from '@/lib/db/scan-repository';
import { getServerConfig } from '@/lib/env/server';
import { PageSpeedInsightsAdapter } from '@/lib/scanner/pagespeed-adapter';
import { QuotaExceededError, ScanOrchestrator } from '@/lib/scanner/orchestrator';
import { ScanFailureError } from '@/lib/scanner/types';
import { rescanSchema } from '@/lib/validation/schemas';

const uuidSchema = z.string().uuid();

export async function POST(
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

  let body: unknown = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = rescanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Invalid rescan request.' } },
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

    const scanRepo = getScanRepository();
    const existing = await scanRepo.findScanReportByIdForUser(id, user.uid);
    if (!existing) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Original scan not found.' } },
        { status: 404 }
      );
    }

    const cfg = getServerConfig();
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
      siteId: existing.scan.siteId,
      submittedUrl: existing.scan.submittedUrl,
      deviceSelection: parsed.data.deviceProfile ?? existing.scan.deviceProfile,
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
        { error: { code: 'QUOTA_EXCEEDED', message: err.message } },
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
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to queue rescan.' } },
      { status: 500 }
    );
  }
}
