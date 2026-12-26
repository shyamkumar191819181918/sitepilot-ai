import 'server-only';

import type { DeviceProfile, ScanRecord } from '@/types/domain';
import type { ScanReportBundle, ScanRepository } from '@/lib/db/scan-repository';
import {
  defaultDnsLookup,
  validatePublicTargetWithDns,
  type DnsLookupFn,
} from '@/lib/security/ssrf-guard';
import {
  ScanFailureError,
  type ScanDeviceSelection,
  type WebsiteScannerAdapter,
} from './types';

export interface OrchestratorOptions {
  scanner: WebsiteScannerAdapter;
  repository: ScanRepository;
  maxScansPerUserPerDay: number;
  dnsLookup?: DnsLookupFn;
  now?: () => Date;
}

export interface OrchestratedProfileResult {
  deviceProfile: DeviceProfile;
  status: 'completed' | 'failed';
  scan: ScanRecord;
  report: ScanReportBundle | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface OrchestratedScanBatch {
  submittedUrl: string;
  selection: ScanDeviceSelection;
  profiles: OrchestratedProfileResult[];
  usage: {
    usedToday: number;
    limitPerDay: number;
  };
}

export class QuotaExceededError extends Error {
  constructor(
    public readonly used: number,
    public readonly limit: number,
    public readonly requested: number
  ) {
    super(
      `Daily scan limit reached (${used}/${limit} used today; requested ${requested}). Try again tomorrow.`
    );
    this.name = 'QuotaExceededError';
  }
}

function getUtcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Coordinates safe scan submission, SSRF validation, fair-use enforcement,
 * status transitions (queued -> running -> completed | failed), and persistence
 * for mobile, desktop, or both profiles independently.
 */
export class ScanOrchestrator {
  private readonly scanner: WebsiteScannerAdapter;
  private readonly repository: ScanRepository;
  private readonly maxScansPerUserPerDay: number;
  private readonly dnsLookup: DnsLookupFn;
  private readonly now: () => Date;

  constructor(options: OrchestratorOptions) {
    this.scanner = options.scanner;
    this.repository = options.repository;
    this.maxScansPerUserPerDay = options.maxScansPerUserPerDay;
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
    this.now = options.now ?? (() => new Date());
  }

  async runScan(input: {
    userId: string;
    siteId: string;
    submittedUrl: string;
    deviceSelection: ScanDeviceSelection;
  }): Promise<OrchestratedScanBatch> {
    // 1. Validate URL syntax + DNS resolution before creating any scan record
    const check = await validatePublicTargetWithDns(input.submittedUrl, this.dnsLookup);
    if (!check.valid || !check.normalizedUrl) {
      throw new ScanFailureError(
        check.errorCode ?? 'SSRF_BLOCKED',
        check.errorMessage ?? 'Submitted URL is not permitted for scanning.',
        false
      );
    }

    const profilesToRun: DeviceProfile[] =
      input.deviceSelection === 'both' ? ['mobile', 'desktop'] : [input.deviceSelection];

    // 2. Enforce conservative daily fair-use quota
    const periodKey = getUtcDateKey(this.now());
    const usedBefore = await this.repository.getDailyScanCount(input.userId, periodKey);
    if (usedBefore + profilesToRun.length > this.maxScansPerUserPerDay) {
      throw new QuotaExceededError(
        usedBefore,
        this.maxScansPerUserPerDay,
        profilesToRun.length
      );
    }

    let usedToday = usedBefore;
    const results: OrchestratedProfileResult[] = [];

    // 3. Process each requested device profile independently so a single profile
    //    failure is reported honestly without erasing the other profile's results.
    for (const deviceProfile of profilesToRun) {
      const queued = await this.repository.createQueuedScan({
        siteId: input.siteId,
        userId: input.userId,
        submittedUrl: check.normalizedUrl,
        deviceProfile,
      });

      usedToday = await this.repository.incrementDailyScanCount(input.userId, periodKey);

      await this.repository.markScanRunning(queued.id, input.userId, this.now().toISOString());

      try {
        const output = await this.scanner.runAudit({
          scanId: queued.id,
          submittedUrl: check.normalizedUrl,
          deviceProfile,
        });

        const bundle = await this.repository.completeScanWithResults({
          scanId: queued.id,
          userId: input.userId,
          completedAt: this.now().toISOString(),
          output,
        });

        results.push({
          deviceProfile,
          status: 'completed',
          scan: bundle.scan,
          report: bundle,
          errorCode: null,
          errorMessage: null,
        });
      } catch (err) {
        const failureCode = err instanceof ScanFailureError ? err.code : 'SCAN_FAILED';
        const failureMessageSafe =
          err instanceof ScanFailureError
            ? err.safeMessage
            : 'The website scan failed unexpectedly. Please try again later.';

        const failedScan = await this.repository.failScan({
          scanId: queued.id,
          userId: input.userId,
          completedAt: this.now().toISOString(),
          failureCode,
          failureMessageSafe,
        });

        results.push({
          deviceProfile,
          status: 'failed',
          scan: failedScan,
          report: null,
          errorCode: failureCode,
          errorMessage: failureMessageSafe,
        });
      }
    }

    return {
      submittedUrl: check.normalizedUrl,
      selection: input.deviceSelection,
      profiles: results,
      usage: {
        usedToday,
        limitPerDay: this.maxScansPerUserPerDay,
      },
    };
  }
}
