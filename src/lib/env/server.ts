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

export const DEFAULT_POSTGRES_POOL_MAX = 5;
export const MAX_POSTGRES_POOL_MAX = 100;
export const DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS = 10_000;
export const DEFAULT_POSTGRES_IDLE_TIMEOUT_MS = 30_000;

export type CloudSqlIpAddressType = 'PUBLIC' | 'PRIVATE' | 'PSC';

export interface PostgresPoolSettings {
  max: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
}

export type PostgresConnectionConfig =
  | {
      mode: 'local';
      connectionString: string;
      pool: PostgresPoolSettings;
    }
  | {
      mode: 'cloud-sql';
      instanceConnectionName: string;
      database: string;
      iamDbUser: string;
      ipType?: CloudSqlIpAddressType;
      pool: PostgresPoolSettings;
    };

export type PostgresConfigErrorCode =
  | 'POSTGRES_NOT_CONFIGURED'
  | 'POSTGRES_CONFIG_AMBIGUOUS'
  | 'POSTGRES_CONFIG_INCOMPLETE'
  | 'POSTGRES_CONFIG_INVALID'
  | 'POSTGRES_LOCAL_DISALLOWED_IN_PRODUCTION';

/**
 * Safe configuration error that never embeds raw connection strings, passwords,
 * or secret environment values.
 */
export class PostgresConfigurationError extends Error {
  constructor(
    public readonly code: PostgresConfigErrorCode,
    public readonly safeMessage: string
  ) {
    super(safeMessage);
    this.name = 'PostgresConfigurationError';
  }
}

function parseStrictPoolMax(raw: string | undefined): number {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return DEFAULT_POSTGRES_POOL_MAX;
  if (!/^\d+$/.test(trimmed)) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'CLOUD_SQL_POOL_MAX must be a positive integer.'
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_POSTGRES_POOL_MAX) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      `CLOUD_SQL_POOL_MAX must be an integer between 1 and ${MAX_POSTGRES_POOL_MAX}.`
    );
  }
  return parsed;
}

function parseCloudSqlIpType(raw: string | undefined): CloudSqlIpAddressType | undefined {
  const trimmed = raw?.trim().toUpperCase() ?? '';
  if (!trimmed) return undefined;
  if (trimmed === 'PUBLIC' || trimmed === 'PRIVATE' || trimmed === 'PSC') {
    return trimmed;
  }
  throw new PostgresConfigurationError(
    'POSTGRES_CONFIG_INVALID',
    'CLOUD_SQL_IP_TYPE must be one of PUBLIC, PRIVATE, or PSC.'
  );
}

function validateDatabaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'DATABASE_URL must be a valid PostgreSQL connection URL.'
    );
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'DATABASE_URL must use the postgres:// or postgresql:// scheme.'
    );
  }
  if (!parsed.hostname) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'DATABASE_URL must include a database hostname.'
    );
  }
  return rawUrl;
}

function validateInstanceConnectionName(raw: string): string {
  if (/\s/.test(raw)) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'CLOUD_SQL_INSTANCE_CONNECTION_NAME must not contain whitespace.'
    );
  }
  const parts = raw.split(':');
  // Supports both standard project:region:instance and legacy domain:project:region:instance
  if (parts.length < 3 || parts.some((part) => part.length === 0)) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_INVALID',
      'CLOUD_SQL_INSTANCE_CONNECTION_NAME must use the project:region:instance format.'
    );
  }
  return raw;
}

/**
 * Resolves and strictly validates PostgreSQL connection configuration for ADR-0002:
 * - Local / test mode: direct `DATABASE_URL` (disallowed when `NODE_ENV === 'production'`).
 * - Cloud SQL mode: complete `CLOUD_SQL_*` IAM connector configuration.
 * - Rejects missing, incomplete, invalid, or ambiguous (both local + Cloud SQL) configs.
 *
 * NOTE: Configuration validity indicates readiness only; it does NOT verify live connectivity.
 */
export function resolvePostgresConnectionConfig(
  env: NodeJS.ProcessEnv = process.env
): PostgresConnectionConfig {
  const nodeEnv = (env.NODE_ENV ?? 'development').trim().toLowerCase();
  const databaseUrl = clean(env.DATABASE_URL);
  const instanceConnectionName = clean(env.CLOUD_SQL_INSTANCE_CONNECTION_NAME);
  const databaseName = clean(env.CLOUD_SQL_DATABASE_NAME);
  const iamDbUser = clean(env.CLOUD_SQL_IAM_DB_USER);
  const rawIpType = clean(env.CLOUD_SQL_IP_TYPE);
  const hasAnyCloudSqlIdentity = Boolean(
    instanceConnectionName || databaseName || iamDbUser || rawIpType
  );

  if (hasAnyCloudSqlIdentity && databaseUrl) {
    throw new PostgresConfigurationError(
      'POSTGRES_CONFIG_AMBIGUOUS',
      'Configure either DATABASE_URL (local/test) or CLOUD_SQL_* (Cloud SQL Connector), not both.'
    );
  }

  const pool: PostgresPoolSettings = {
    max: parseStrictPoolMax(env.CLOUD_SQL_POOL_MAX),
    connectionTimeoutMillis: DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: DEFAULT_POSTGRES_IDLE_TIMEOUT_MS,
  };

  if (hasAnyCloudSqlIdentity) {
    const missing: string[] = [];
    if (!instanceConnectionName) missing.push('CLOUD_SQL_INSTANCE_CONNECTION_NAME');
    if (!databaseName) missing.push('CLOUD_SQL_DATABASE_NAME');
    if (!iamDbUser) missing.push('CLOUD_SQL_IAM_DB_USER');

    if (missing.length > 0) {
      throw new PostgresConfigurationError(
        'POSTGRES_CONFIG_INCOMPLETE',
        `Incomplete Cloud SQL configuration. Missing required variable(s): ${missing.join(', ')}.`
      );
    }

    const ipType = parseCloudSqlIpType(rawIpType);

    return {
      mode: 'cloud-sql',
      instanceConnectionName: validateInstanceConnectionName(instanceConnectionName),
      database: databaseName,
      iamDbUser,
      ...(ipType ? { ipType } : {}),
      pool,
    };
  }

  if (databaseUrl) {
    if (nodeEnv === 'production') {
      throw new PostgresConfigurationError(
        'POSTGRES_LOCAL_DISALLOWED_IN_PRODUCTION',
        'Direct DATABASE_URL connections are disallowed when NODE_ENV=production. Configure CLOUD_SQL_* for Cloud SQL Connector with IAM authentication.'
      );
    }
    return {
      mode: 'local',
      connectionString: validateDatabaseUrl(databaseUrl),
      pool,
    };
  }

  throw new PostgresConfigurationError(
    'POSTGRES_NOT_CONFIGURED',
    'PostgreSQL is not configured. Set DATABASE_URL (local/test) or complete CLOUD_SQL_* variables (Cloud SQL Connector).'
  );
}

export function isFirebaseAdminConfigured(): boolean {
  const cfg = getServerConfig();
  return Boolean(cfg.gcpProjectId);
}

/**
 * Returns true when either a valid local/test `DATABASE_URL` (non-production)
 * or a complete, valid `CLOUD_SQL_*` configuration is present.
 * Does NOT verify live database reachability.
 */
export function isPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    resolvePostgresConnectionConfig(env);
    return true;
  } catch {
    return false;
  }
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
    postgresConfigured: isPostgresConfigured(),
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
