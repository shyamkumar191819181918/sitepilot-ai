import type { AuditCategory, DeviceProfile, FindingRecord, ScanResultRecord } from '@/types/domain';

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
  categoryResults: Omit<ScanResultRecord, 'id' | 'createdAt'>[];
  findings: Omit<FindingRecord, 'id' | 'createdAt'>[];
}

export interface WebsiteScannerAdapter {
  readonly engineId: 'pagespeed-insights' | 'lighthouse-worker';
  runAudit(input: ScanRequestInput): Promise<NormalizedScanOutput>;
}
