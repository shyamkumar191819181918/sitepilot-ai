import 'server-only';

function clean(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed.startsWith('your-')) return '';
  if (trimmed.includes('USER:PASSWORD@HOST')) return '';
  return trimmed;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface ServerConfig {
  nodeEnv: string;
  port: number;
  gcpProjectId: string | null;
  databaseUrlConfigured: boolean;
  sqlConnectServiceId: string | null;
  sqlConnectLocation: string | null;
  sqlConnectConnectorId: string | null;
  pagespeedApiKeyConfigured: boolean;
  scanTimeoutMs: number;
  scanMaxRedirects: number;
  scanMaxResponseBytes: number;
  aiProvider: 'gemini' | 'openai' | 'none';
  aiModel: string | null;
  aiApiKeyConfigured: boolean;
  aiRequestTimeoutMs: number;
  aiEnableRuleFallback: boolean;
  maxScansPerUserPerDay: number;
  maxAiRequestsPerUserPerDay: number;
  sessionCookieName: string;
}

function resolveAIApiKey(provider: 'gemini' | 'openai' | 'none'): string | null {
  const genericKey = clean(process.env.AI_API_KEY);
  if (genericKey) return genericKey;
  if (provider === 'gemini') {
    const geminiKey = clean(process.env.GEMINI_API_KEY);
    if (geminiKey) return geminiKey;
  }
  return null;
}

export function getConfiguredAIApiKey(): string | null {
  const rawProvider = (process.env.AI_PROVIDER ?? 'none').trim().toLowerCase();
  const aiProvider: 'gemini' | 'openai' | 'none' =
    rawProvider === 'gemini' || rawProvider === 'openai' ? rawProvider : 'none';
  return resolveAIApiKey(aiProvider);
}

export function getServerConfig(): ServerConfig {
  const rawProvider = (process.env.AI_PROVIDER ?? 'none').trim().toLowerCase();
  const aiProvider: 'gemini' | 'openai' | 'none' =
    rawProvider === 'gemini' || rawProvider === 'openai' ? rawProvider : 'none';

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: parsePositiveInt(process.env.PORT, 8080),
    gcpProjectId: clean(process.env.GOOGLE_CLOUD_PROJECT) || null,
    databaseUrlConfigured: Boolean(clean(process.env.DATABASE_URL)),
    sqlConnectServiceId: clean(process.env.FIREBASE_SQL_CONNECT_SERVICE_ID) || null,
    sqlConnectLocation: clean(process.env.FIREBASE_SQL_CONNECT_LOCATION) || null,
    sqlConnectConnectorId: clean(process.env.FIREBASE_SQL_CONNECT_CONNECTOR_ID) || null,
    pagespeedApiKeyConfigured: Boolean(clean(process.env.PAGESPEED_INSIGHTS_API_KEY)),
    scanTimeoutMs: parsePositiveInt(process.env.SCAN_TIMEOUT_MS, 45000),
    scanMaxRedirects: parsePositiveInt(process.env.SCAN_MAX_REDIRECTS, 5),
    scanMaxResponseBytes: parsePositiveInt(process.env.SCAN_MAX_RESPONSE_BYTES, 5_242_880),
    aiProvider,
    aiModel: clean(process.env.AI_MODEL) || null,
    aiApiKeyConfigured: Boolean(resolveAIApiKey(aiProvider)),
    aiRequestTimeoutMs: parsePositiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 20000),
    aiEnableRuleFallback: process.env.AI_ENABLE_RULE_FALLBACK !== 'false',
    maxScansPerUserPerDay: parsePositiveInt(process.env.MAX_SCANS_PER_USER_PER_DAY, 3),
    maxAiRequestsPerUserPerDay: parsePositiveInt(
      process.env.MAX_AI_REQUESTS_PER_USER_PER_DAY,
      10
    ),
    sessionCookieName: 'sitepilot_session',
  };
}

export function isFirebaseAdminConfigured(): boolean {
  const cfg = getServerConfig();
  return Boolean(cfg.gcpProjectId);
}

export function isPostgresConfigured(): boolean {
  const cfg = getServerConfig();
  return cfg.databaseUrlConfigured;
}

export function getSafeOperationalStatus() {
  const cfg = getServerConfig();
  return {
    firebaseClientConfigured: Boolean(
      clean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY) &&
        clean(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN) &&
        clean(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) &&
        clean(process.env.NEXT_PUBLIC_FIREBASE_APP_ID)
    ),
    firebaseAdminConfigured: Boolean(cfg.gcpProjectId),
    postgresConfigured: cfg.databaseUrlConfigured,
    sqlConnectConfigured: Boolean(
      cfg.sqlConnectServiceId && cfg.sqlConnectLocation && cfg.sqlConnectConnectorId
    ),
    pagespeedApiKeyConfigured: cfg.pagespeedApiKeyConfigured,
    aiProvider: cfg.aiProvider,
    aiConfigured: cfg.aiProvider !== 'none' && cfg.aiApiKeyConfigured,
    aiEnableRuleFallback: cfg.aiEnableRuleFallback,
    limits: {
      maxScansPerUserPerDay: cfg.maxScansPerUserPerDay,
      maxAiRequestsPerUserPerDay: cfg.maxAiRequestsPerUserPerDay,
    },
  };
}
