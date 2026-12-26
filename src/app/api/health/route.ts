import { NextResponse } from 'next/server';
import { getSafeOperationalStatus } from '@/lib/env/server';
import type { ServiceHealthItem } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function GET() {
  const status = getSafeOperationalStatus();

  const services: ServiceHealthItem[] = [
    {
      id: 'firebase-auth-client',
      label: 'Firebase Authentication (Client)',
      configured: status.firebaseClientConfigured,
      stage: 'Stage 1',
      detail: status.firebaseClientConfigured
        ? 'Public Firebase Web configuration detected.'
        : 'Add NEXT_PUBLIC_FIREBASE_* values to .env.local after provisioning Firebase Auth.',
    },
    {
      id: 'firebase-auth-admin',
      label: 'Firebase Authentication (Server Verification)',
      configured: status.firebaseAdminConfigured,
      stage: 'Stage 1',
      detail: status.firebaseAdminConfigured
        ? 'GOOGLE_CLOUD_PROJECT detected for ID token verification.'
        : 'Set GOOGLE_CLOUD_PROJECT and server credentials to enable protected API routes.',
    },
    {
      id: 'postgres-sql-connect',
      label: 'PostgreSQL via Firebase SQL Connect',
      configured: status.postgresConfigured || status.sqlConnectConfigured,
      stage: 'Stage 1 (Schema Planned)',
      detail:
        status.postgresConfigured || status.sqlConnectConfigured
          ? 'Connection settings detected; live binding activates after provisioning.'
          : 'Schema planned in sql/migrations/ and dataconnect/. No cloud database provisioned yet.',
    },
    {
      id: 'pagespeed-insights',
      label: 'Google PageSpeed Insights API',
      configured: status.pagespeedApiKeyConfigured,
      stage: 'Stage 2 (Implemented)',
      detail: status.pagespeedApiKeyConfigured
        ? 'API key detected; adapter ready. Requires PostgreSQL persistence to store scan runs.'
        : 'Adapter implemented (optional API key not set). Public quota is rate-limited; persistence requires PostgreSQL.',
    },
    {
      id: 'ai-provider',
      label: `AI Provider Adapter (${status.aiProvider})`,
      configured: status.aiConfigured,
      stage: 'Stage 3 (Implemented)',
      detail: status.aiConfigured
        ? `Configured for ${status.aiProvider} (explanations and recommendations) with Zod validation, grounding checks, and CSRF/prompt guards. Persistence requires PostgreSQL.`
        : status.aiEnableRuleFallback
          ? 'No external AI key configured. Deterministic rule-based fallback is enabled for explanations and recommendations.'
          : 'No external AI key configured and rule-based fallback is disabled.',
    },
    {
      id: 'fix-approval-centre',
      label: 'Fix Approval Centre (MVP Review Only)',
      configured: status.postgresConfigured || status.sqlConnectConfigured,
      stage: 'Stage 4 (Implemented)',
      detail:
        'Human review & approval workflow with canonical SHA-256 patch hashing and immutable audit history. Does not modify external websites. Persistence requires PostgreSQL.',
    },
  ];

  return NextResponse.json({
    ok: true,
    stage: 'stage-4-fix-approval-centre',
    timestamp: new Date().toISOString(),
    limits: status.limits,
    services,
  });
}
