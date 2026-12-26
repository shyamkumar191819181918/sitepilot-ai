import 'server-only';

import { isPostgresConfigured } from '@/lib/env/server';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import type {
  DeviceProfile,
  FindingRecord,
  ScanRecord,
  ScanResultRecord,
} from '@/types/domain';
import type { NormalizedScanOutput } from '@/lib/scanner/types';

export interface ScanReportBundle {
  scan: ScanRecord;
  results: ScanResultRecord[];
  findings: FindingRecord[];
}

/**
 * Persistent PostgreSQL repository contract for scans, category results,
 * normalised findings, and fair-use counters (SITEPILOT_MASTER_SPEC.md §11).
 *
 * Preserves the relational PostgreSQL / Firebase SQL Connect architecture.
 * Firestore is NOT used, and no in-memory fallback impersonates persistence.
 */
export interface ScanRepository {
  createQueuedScan(input: {
    siteId: string;
    userId: string;
    submittedUrl: string;
    deviceProfile: DeviceProfile;
  }): Promise<ScanRecord>;
  markScanRunning(scanId: string, userId: string, startedAt: string): Promise<void>;
  completeScanWithResults(input: {
    scanId: string;
    userId: string;
    completedAt: string;
    output: NormalizedScanOutput;
  }): Promise<ScanReportBundle>;
  failScan(input: {
    scanId: string;
    userId: string;
    completedAt: string;
    failureCode: string;
    failureMessageSafe: string;
  }): Promise<ScanRecord>;
  findScanReportByIdForUser(scanId: string, userId: string): Promise<ScanReportBundle | null>;
  listScansBySiteForUser(siteId: string, userId: string): Promise<ScanRecord[]>;
  findFindingByIdForUser(findingId: string, userId: string): Promise<FindingRecord | null>;
  getDailyScanCount(userId: string, periodStartDate: string): Promise<number>;
  incrementDailyScanCount(userId: string, periodStartDate: string): Promise<number>;
}

export function getScanRepository(): ScanRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  // Live SQL Connect / PostgreSQL implementation binds here after cloud provisioning.
  throw new DatabaseNotConfiguredError();
}
