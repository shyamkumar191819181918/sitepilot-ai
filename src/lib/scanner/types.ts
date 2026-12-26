import type {
  AuditCategory,
  DeviceProfile,
  FindingRecord,
  ScanResultRecord,
  Severity,
} from '@/types/domain';

export type ScanDeviceSelection = DeviceProfile | 'both';

export interface MetricEntry {
  key: string;
  label: string;
  value: number | null;
  unit: string | null;
  displayValue: string | null;
  category?: string | null;
  source: 'lab' | 'field';
}

export interface ScanRequestInput {
  scanId: string;
  submittedUrl: string;
  deviceProfile: DeviceProfile;
  categories?: AuditCategory[];
  timeoutMs?: number;
}

export interface NormalizedScanOutput {
  scannerVersion: string | null;
  sourceEngine: 'pagespeed-insights' | 'lighthouse-worker';
  requestedUrl: string;
  finalUrl: string | null;
  deviceProfile: DeviceProfile;
  fetchedAt: string | null;
  categoryResults: Omit<ScanResultRecord, 'id' | 'createdAt'>[];
  findings: Omit<FindingRecord, 'id' | 'createdAt'>[];
  labMetrics: MetricEntry[];
  fieldMetrics: MetricEntry[];
  limitations: string[];
}

export class ScanFailureError extends Error {
  constructor(
    public readonly code: string,
    public readonly safeMessage: string,
    public readonly retryable: boolean = false
  ) {
    super(safeMessage);
    this.name = 'ScanFailureError';
  }
}

export interface WebsiteScannerAdapter {
  readonly engineId: 'pagespeed-insights' | 'lighthouse-worker';
  runAudit(input: ScanRequestInput): Promise<NormalizedScanOutput>;
}

export interface FindingClassification {
  severity: Severity;
  priority: number;
  priorityReason: string;
}
