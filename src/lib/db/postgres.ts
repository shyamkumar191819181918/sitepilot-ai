import 'server-only';

import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from '@google-cloud/cloud-sql-connector';
import { Pool, type PoolConfig } from 'pg';
import {
  DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
  DEFAULT_POSTGRES_IDLE_TIMEOUT_MS,
  DEFAULT_POSTGRES_POOL_MAX,
  resolvePostgresConnectionConfig,
  type CloudSqlIpAddressType,
  type PostgresConnectionConfig,
} from '@/lib/env/server';

export {
  DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
  DEFAULT_POSTGRES_IDLE_TIMEOUT_MS,
  DEFAULT_POSTGRES_POOL_MAX,
};

/**
 * NOTE on PostgreSQL type parsers (ADR-0002 / Task 4A):
 * This module intentionally does NOT override any global `pg.types` parsers.
 * - NUMERIC / DECIMAL retain exact precision (returned as strings by `pg`).
 * - JSONB parses via `pg`'s default JSON parser.
 * - UUID and TEXT preserve their native string semantics.
 * - TIMESTAMPTZ preserves timezone-aware Date parsing via `pg` defaults.
 */

export type DatabasePoolErrorCode = 'POOL_INIT_FAILED' | 'POOL_CLOSING';

/**
 * Safe database pool error that never embeds connection strings, credentials,
 * tokens, or raw driver error messages.
 */
export class DatabasePoolError extends Error {
  constructor(
    public readonly code: DatabasePoolErrorCode,
    public readonly safeMessage: string
  ) {
    super(safeMessage);
    this.name = 'DatabasePoolError';
  }
}

interface PostgresRuntimeState {
  pool: Pool | null;
  connector: Connector | null;
  initPromise: Promise<Pool> | null;
  closingPromise: Promise<void> | null;
  mode: PostgresConnectionConfig['mode'] | null;
}

const GLOBAL_STATE_KEY = Symbol.for('sitepilot.postgres.runtimeState');

type GlobalWithPostgresState = typeof globalThis & {
  [GLOBAL_STATE_KEY]?: PostgresRuntimeState;
};

function getRuntimeState(): PostgresRuntimeState {
  const g = globalThis as GlobalWithPostgresState;
  if (!g[GLOBAL_STATE_KEY]) {
    g[GLOBAL_STATE_KEY] = {
      pool: null,
      connector: null,
      initPromise: null,
      closingPromise: null,
      mode: null,
    };
  }
  return g[GLOBAL_STATE_KEY];
}

function extractSafeErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/.test(rawCode)) {
      return rawCode;
    }
  }
  return 'UNKNOWN';
}

function mapIpAddressType(ipType: CloudSqlIpAddressType): IpAddressTypes {
  switch (ipType) {
    case 'PUBLIC':
      return IpAddressTypes.PUBLIC;
    case 'PRIVATE':
      return IpAddressTypes.PRIVATE;
    case 'PSC':
      return IpAddressTypes.PSC;
  }
}

function attachSafePoolErrorListener(pool: Pool): void {
  // Attached once per created Pool instance; never logs credentials, SQL, or raw messages.
  pool.on('error', (err) => {
    console.error('[postgres] Idle database client error:', {
      code: extractSafeErrorCode(err),
    });
  });
}

async function createPoolFromConfig(
  config: PostgresConnectionConfig
): Promise<{ pool: Pool; connector: Connector | null }> {
  const basePoolOptions: PoolConfig = {
    max: config.pool.max,
    connectionTimeoutMillis: config.pool.connectionTimeoutMillis,
    idleTimeoutMillis: config.pool.idleTimeoutMillis,
  };

  if (config.mode === 'local') {
    const pool = new Pool({
      ...basePoolOptions,
      connectionString: config.connectionString,
    });
    attachSafePoolErrorListener(pool);
    return { pool, connector: null };
  }

  // Cloud SQL mode uses Application Default Credentials (ADC) and automatic
  // IAM database authentication. Never transforms or invents credentials.
  const connector = new Connector();
  try {
    const clientOpts = await connector.getOptions({
      instanceConnectionName: config.instanceConnectionName,
      authType: AuthTypes.IAM,
      ...(config.ipType ? { ipType: mapIpAddressType(config.ipType) } : {}),
    });

    const pool = new Pool({
      ...clientOpts,
      ...basePoolOptions,
      database: config.database,
      user: config.iamDbUser,
    });
    attachSafePoolErrorListener(pool);
    return { pool, connector };
  } catch (err) {
    try {
      connector.close();
    } catch {
      // Best-effort cleanup on initialization failure.
    }
    console.error('[postgres] Failed to initialize Cloud SQL Connector:', {
      code: extractSafeErrorCode(err),
    });
    throw new DatabasePoolError(
      'POOL_INIT_FAILED',
      'Failed to initialize Cloud SQL PostgreSQL connection pool.'
    );
  }
}

/**
 * Returns the lazy, per-process PostgreSQL `Pool` singleton.
 *
 * - Performs NO database connection during module import.
 * - Safe across Next.js development hot reloads via `globalThis`.
 * - Deduplicates concurrent initialization calls via a shared promise.
 * - Rejects missing, incomplete, invalid, or ambiguous environment config.
 * - Remember: `max` is PER Node.js process; Cloud Run horizontal scaling
 *   multiplies active pools across instances.
 */
export async function getPostgresPool(): Promise<Pool> {
  const state = getRuntimeState();

  if (state.closingPromise) {
    throw new DatabasePoolError(
      'POOL_CLOSING',
      'PostgreSQL pool is currently shutting down.'
    );
  }

  if (state.pool) {
    return state.pool;
  }

  if (state.initPromise) {
    return state.initPromise;
  }

  // Validate configuration synchronously before creating any resources.
  const config = resolvePostgresConnectionConfig();

  const pendingInit = createPoolFromConfig(config)
    .then(({ pool, connector }) => {
      state.pool = pool;
      state.connector = connector;
      state.mode = config.mode;
      state.initPromise = null;
      return pool;
    })
    .catch((err) => {
      state.initPromise = null;
      throw err;
    });

  state.initPromise = pendingInit;
  return pendingInit;
}

/**
 * Returns the active pool mode without opening a connection, or `null` if
 * the pool has not been initialized yet.
 */
export function getActivePostgresPoolMode(): PostgresConnectionConfig['mode'] | null {
  return getRuntimeState().mode;
}

/**
 * Gracefully drains the singleton `Pool` and closes any active Cloud SQL
 * `Connector`. Safe to call multiple times or when no pool exists.
 * Never calls `process.exit()`.
 */
export async function closePostgresPool(): Promise<void> {
  const state = getRuntimeState();

  if (state.closingPromise) {
    return state.closingPromise;
  }

  const shutdown = (async () => {
    if (state.initPromise) {
      try {
        await state.initPromise;
      } catch {
        // Initialization already failed and cleaned up its connector.
      }
    }

    const pool = state.pool;
    const connector = state.connector;
    state.pool = null;
    state.connector = null;
    state.initPromise = null;
    state.mode = null;

    let endError: unknown = null;
    if (pool) {
      try {
        await pool.end();
      } catch (err) {
        endError = err;
        console.error('[postgres] Error ending PostgreSQL pool:', {
          code: extractSafeErrorCode(err),
        });
      }
    }

    if (connector) {
      try {
        connector.close();
      } catch (err) {
        console.error('[postgres] Error closing Cloud SQL Connector:', {
          code: extractSafeErrorCode(err),
        });
      }
    }

    if (endError) {
      throw new DatabasePoolError(
        'POOL_CLOSING',
        'Failed to cleanly shut down the PostgreSQL connection pool.'
      );
    }
  })().finally(() => {
    state.closingPromise = null;
  });

  state.closingPromise = shutdown;
  return shutdown;
}
