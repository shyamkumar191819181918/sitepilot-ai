import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const poolInstances: Array<{
    options: Record<string, unknown>;
    end: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    listeners: Record<string, Array<(...args: unknown[]) => void>>;
  }> = [];
  const connectorInstances: Array<{
    getOptions: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }> = [];
  const getOptionsImpl = vi.fn();

  return {
    poolInstances,
    connectorInstances,
    getOptionsImpl,
  };
});

vi.mock('pg', () => {
  class MockPool {
    public readonly options: Record<string, unknown>;
    public readonly end = vi.fn(async () => undefined);
    public readonly listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    public readonly on = vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(listener);
      return this;
    });

    constructor(options: Record<string, unknown>) {
      this.options = options;
      mocks.poolInstances.push(this);
    }
  }
  return { Pool: MockPool };
});

vi.mock('@google-cloud/cloud-sql-connector', () => {
  class MockConnector {
    public readonly getOptions = mocks.getOptionsImpl;
    public readonly close = vi.fn();

    constructor() {
      mocks.connectorInstances.push(this);
    }
  }

  return {
    Connector: MockConnector,
    AuthTypes: {
      PASSWORD: 'PASSWORD',
      IAM: 'IAM',
    },
    IpAddressTypes: {
      PUBLIC: 'PUBLIC',
      PRIVATE: 'PRIVATE',
      PSC: 'PSC',
      SQL_DATA: 'SQL_DATA',
    },
  };
});

import {
  DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
  DEFAULT_POSTGRES_IDLE_TIMEOUT_MS,
  DEFAULT_POSTGRES_POOL_MAX,
  PostgresConfigurationError,
  isPostgresConfigured,
  resolvePostgresConnectionConfig,
} from '@/lib/env/server';
import {
  DatabasePoolError,
  closePostgresPool,
  getActivePostgresPoolMode,
  getPostgresPool,
} from '@/lib/db/postgres';
import {
  DatabaseTransactionError,
  InvalidTransactionUserError,
  withVerifiedUserTransaction,
} from '@/lib/db/transaction';
import type { Pool, PoolClient } from 'pg';

const DB_ENV_KEYS = [
  'NODE_ENV',
  'DATABASE_URL',
  'CLOUD_SQL_INSTANCE_CONNECTION_NAME',
  'CLOUD_SQL_DATABASE_NAME',
  'CLOUD_SQL_IAM_DB_USER',
  'CLOUD_SQL_IP_TYPE',
  'CLOUD_SQL_POOL_MAX',
] as const;

describe('PostgreSQL connection configuration (resolvePostgresConnectionConfig)', () => {
  it('throws POSTGRES_NOT_CONFIGURED when neither local nor Cloud SQL variables are set', () => {
    expect(() => resolvePostgresConnectionConfig({ NODE_ENV: 'development' })).toThrow(
      PostgresConfigurationError
    );
    try {
      resolvePostgresConnectionConfig({ NODE_ENV: 'development' });
    } catch (err) {
      expect(err).toBeInstanceOf(PostgresConfigurationError);
      expect((err as PostgresConfigurationError).code).toBe('POSTGRES_NOT_CONFIGURED');
    }
    expect(isPostgresConfigured({ NODE_ENV: 'development' })).toBe(false);
  });

  it('treats .env.example placeholder DATABASE_URL as unconfigured', () => {
    expect(
      isPostgresConfigured({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require',
      })
    ).toBe(false);
  });

  it('resolves valid local DATABASE_URL with conservative defaults', () => {
    const cfg = resolvePostgresConnectionConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://sitepilot:secret@127.0.0.1:5432/sitepilot_db',
    });
    expect(cfg).toEqual({
      mode: 'local',
      connectionString: 'postgresql://sitepilot:secret@127.0.0.1:5432/sitepilot_db',
      pool: {
        max: DEFAULT_POSTGRES_POOL_MAX,
        connectionTimeoutMillis: DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
        idleTimeoutMillis: DEFAULT_POSTGRES_IDLE_TIMEOUT_MS,
      },
    });
    expect(DEFAULT_POSTGRES_POOL_MAX).toBe(5);
    expect(DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS).toBe(10_000);
    expect(DEFAULT_POSTGRES_IDLE_TIMEOUT_MS).toBe(30_000);
  });

  it('rejects direct DATABASE_URL when NODE_ENV=production without leaking credentials', () => {
    const secretUrl = 'postgresql://admin:super-secret-password@10.0.0.5:5432/prod_db';
    try {
      resolvePostgresConnectionConfig({ NODE_ENV: 'production', DATABASE_URL: secretUrl });
      expect.unreachable('Expected production guard to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(PostgresConfigurationError);
      const pgErr = err as PostgresConfigurationError;
      expect(pgErr.code).toBe('POSTGRES_LOCAL_DISALLOWED_IN_PRODUCTION');
      expect(pgErr.message).not.toContain('super-secret-password');
      expect(pgErr.message).not.toContain(secretUrl);
    }
    expect(isPostgresConfigured({ NODE_ENV: 'production', DATABASE_URL: secretUrl })).toBe(false);
  });

  it('rejects incomplete Cloud SQL configuration and names missing variables', () => {
    try {
      resolvePostgresConnectionConfig({
        NODE_ENV: 'production',
        CLOUD_SQL_INSTANCE_CONNECTION_NAME: 'my-proj:us-east1:my-inst',
      });
      expect.unreachable('Expected incomplete config error');
    } catch (err) {
      const pgErr = err as PostgresConfigurationError;
      expect(pgErr.code).toBe('POSTGRES_CONFIG_INCOMPLETE');
      expect(pgErr.message).toContain('CLOUD_SQL_DATABASE_NAME');
      expect(pgErr.message).toContain('CLOUD_SQL_IAM_DB_USER');
    }
  });

  it('rejects ambiguous configuration when both DATABASE_URL and CLOUD_SQL_* are set', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://user:pw@127.0.0.1:5432/db',
      CLOUD_SQL_INSTANCE_CONNECTION_NAME: 'my-proj:us-east1:my-inst',
      CLOUD_SQL_DATABASE_NAME: 'sitepilot_db',
      CLOUD_SQL_IAM_DB_USER: 'runtime-sa@my-proj.iam',
    };
    try {
      resolvePostgresConnectionConfig(env);
      expect.unreachable('Expected ambiguous config error');
    } catch (err) {
      const pgErr = err as PostgresConfigurationError;
      expect(pgErr.code).toBe('POSTGRES_CONFIG_AMBIGUOUS');
      expect(pgErr.message).not.toContain('pw');
    }
    expect(isPostgresConfigured(env)).toBe(false);
  });

  it('rejects invalid CLOUD_SQL_POOL_MAX values', () => {
    for (const bad of ['0', '-3', '2.5', '5abc', '101']) {
      expect(() =>
        resolvePostgresConnectionConfig({
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/db',
          CLOUD_SQL_POOL_MAX: bad,
        })
      ).toThrow(PostgresConfigurationError);
    }
  });

  it('rejects invalid DATABASE_URL scheme or malformed URL without leaking raw secret', () => {
    const badSecretUrl = 'mysql://u:leaky-secret@127.0.0.1:3306/db';
    try {
      resolvePostgresConnectionConfig({ NODE_ENV: 'test', DATABASE_URL: badSecretUrl });
      expect.unreachable('Expected invalid URL scheme error');
    } catch (err) {
      const pgErr = err as PostgresConfigurationError;
      expect(pgErr.code).toBe('POSTGRES_CONFIG_INVALID');
      expect(pgErr.message).not.toContain('leaky-secret');
    }

    try {
      resolvePostgresConnectionConfig({ NODE_ENV: 'test', DATABASE_URL: 'not-a-url-secret-123' });
      expect.unreachable('Expected malformed URL error');
    } catch (err) {
      const pgErr = err as PostgresConfigurationError;
      expect(pgErr.code).toBe('POSTGRES_CONFIG_INVALID');
      expect(pgErr.message).not.toContain('secret-123');
    }
  });

  it('rejects invalid CLOUD_SQL_IP_TYPE and invalid instance connection name', () => {
    expect(() =>
      resolvePostgresConnectionConfig({
        NODE_ENV: 'production',
        CLOUD_SQL_INSTANCE_CONNECTION_NAME: 'my-proj:us-east1:my-inst',
        CLOUD_SQL_DATABASE_NAME: 'sitepilot_db',
        CLOUD_SQL_IAM_DB_USER: 'runtime-sa@my-proj.iam',
        CLOUD_SQL_IP_TYPE: 'SQL_DATA',
      })
    ).toThrow(PostgresConfigurationError);

    expect(() =>
      resolvePostgresConnectionConfig({
        NODE_ENV: 'production',
        CLOUD_SQL_INSTANCE_CONNECTION_NAME: 'bad-format',
        CLOUD_SQL_DATABASE_NAME: 'sitepilot_db',
        CLOUD_SQL_IAM_DB_USER: 'runtime-sa@my-proj.iam',
      })
    ).toThrow(PostgresConfigurationError);
  });

  it('accepts complete Cloud SQL IAM configuration with optional IP type and pool max', () => {
    const cfg = resolvePostgresConnectionConfig({
      NODE_ENV: 'production',
      CLOUD_SQL_INSTANCE_CONNECTION_NAME: 'my-proj:us-east1:my-inst',
      CLOUD_SQL_DATABASE_NAME: 'sitepilot_db',
      CLOUD_SQL_IAM_DB_USER: 'runtime-sa@my-proj.iam',
      CLOUD_SQL_IP_TYPE: 'private',
      CLOUD_SQL_POOL_MAX: '8',
    });

    expect(cfg).toEqual({
      mode: 'cloud-sql',
      instanceConnectionName: 'my-proj:us-east1:my-inst',
      database: 'sitepilot_db',
      iamDbUser: 'runtime-sa@my-proj.iam',
      ipType: 'PRIVATE',
      pool: {
        max: 8,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
      },
    });
  });
});

describe('PostgreSQL pool singleton & Cloud SQL Connector lifecycle', () => {
  const savedEnv: Partial<Record<(typeof DB_ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(async () => {
    await closePostgresPool();
    mocks.poolInstances.length = 0;
    mocks.connectorInstances.length = 0;
    mocks.getOptionsImpl.mockReset();
    for (const key of DB_ENV_KEYS) {
      if (key === 'NODE_ENV') continue;
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(async () => {
    await closePostgresPool();
    vi.unstubAllEnvs();
    for (const key of DB_ENV_KEYS) {
      if (key === 'NODE_ENV') continue;
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it('initializes lazily and creates a single pool across concurrent calls', async () => {
    expect(getActivePostgresPoolMode()).toBeNull();
    expect(mocks.poolInstances).toHaveLength(0);

    vi.stubEnv('NODE_ENV', 'test');
    process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/test_db';

    const [p1, p2, p3] = await Promise.all([
      getPostgresPool(),
      getPostgresPool(),
      getPostgresPool(),
    ]);

    expect(p1).toBe(p2);
    expect(p2).toBe(p3);
    expect(getActivePostgresPoolMode()).toBe('local');
    expect(mocks.poolInstances).toHaveLength(1);
    expect(mocks.connectorInstances).toHaveLength(0);
    expect(mocks.poolInstances[0]?.options).toMatchObject({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/test_db',
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    });
  });

  it('constructs Cloud SQL Connector options with AuthTypes.IAM, exact IAM DB user, and closes cleanly', async () => {
    const fakeStream = () => ({ mocked: true });
    mocks.getOptionsImpl.mockResolvedValue({ stream: fakeStream });

    vi.stubEnv('NODE_ENV', 'production');
    process.env.CLOUD_SQL_INSTANCE_CONNECTION_NAME = 'my-proj:us-east1:pg-prod';
    process.env.CLOUD_SQL_DATABASE_NAME = 'sitepilot_db';
    process.env.CLOUD_SQL_IAM_DB_USER = 'sitepilot-runtime@my-proj.iam';
    process.env.CLOUD_SQL_IP_TYPE = 'PRIVATE';
    process.env.CLOUD_SQL_POOL_MAX = '4';

    await getPostgresPool();

    expect(getActivePostgresPoolMode()).toBe('cloud-sql');
    expect(mocks.connectorInstances).toHaveLength(1);
    expect(mocks.getOptionsImpl).toHaveBeenCalledTimes(1);
    expect(mocks.getOptionsImpl).toHaveBeenCalledWith({
      instanceConnectionName: 'my-proj:us-east1:pg-prod',
      authType: 'IAM',
      ipType: 'PRIVATE',
    });
    expect(mocks.poolInstances[0]?.options).toMatchObject({
      stream: fakeStream,
      database: 'sitepilot_db',
      user: 'sitepilot-runtime@my-proj.iam',
      max: 4,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    });

    await closePostgresPool();
    await closePostgresPool(); // idempotent

    expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
    expect(mocks.connectorInstances[0]?.close).toHaveBeenCalledTimes(1);
    expect(getActivePostgresPoolMode()).toBeNull();
  });

  it('cleans up connector and returns safe error without secret leakage if getOptions fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.getOptionsImpl.mockRejectedValue(new Error('raw-secret-token-xyz'));

    vi.stubEnv('NODE_ENV', 'production');
    process.env.CLOUD_SQL_INSTANCE_CONNECTION_NAME = 'my-proj:us-east1:pg-prod';
    process.env.CLOUD_SQL_DATABASE_NAME = 'sitepilot_db';
    process.env.CLOUD_SQL_IAM_DB_USER = 'sitepilot-runtime@my-proj.iam';

    try {
      await getPostgresPool();
      expect.unreachable('Expected POOL_INIT_FAILED');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabasePoolError);
      const poolErr = err as DatabasePoolError;
      expect(poolErr.code).toBe('POOL_INIT_FAILED');
      expect(poolErr.message).not.toContain('raw-secret-token-xyz');
    }

    expect(mocks.connectorInstances[0]?.close).toHaveBeenCalledTimes(1);
    expect(getActivePostgresPoolMode()).toBeNull();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('raw-secret-token-xyz');
    errorSpy.mockRestore();
  });

  it('logs idle-client pool errors safely without leaking raw message or credentials', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('NODE_ENV', 'test');
    process.env.DATABASE_URL = 'postgresql://u:topsecret@127.0.0.1:5432/test_db';

    await getPostgresPool();
    const pool = mocks.poolInstances[0];
    const errListeners = pool?.listeners['error'] ?? [];
    expect(errListeners).toHaveLength(1);

    const idleErr = Object.assign(new Error('connection failed with topsecret'), {
      code: 'ECONNRESET',
    });
    errListeners[0]?.(idleErr);

    expect(errorSpy).toHaveBeenCalledWith('[postgres] Idle database client error:', {
      code: 'ECONNRESET',
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('topsecret');
    errorSpy.mockRestore();
  });

  it('waits for in-flight init during closePostgresPool, rejects new callers with POOL_CLOSING, and closes resources once', async () => {
    let resolveOptions!: (value: { stream: () => { mocked: boolean } }) => void;
    const deferredOptions = new Promise<{ stream: () => { mocked: boolean } }>((resolve) => {
      resolveOptions = resolve;
    });
    mocks.getOptionsImpl.mockReturnValueOnce(deferredOptions);

    vi.stubEnv('NODE_ENV', 'production');
    process.env.CLOUD_SQL_INSTANCE_CONNECTION_NAME = 'my-proj:us-east1:pg-prod';
    process.env.CLOUD_SQL_DATABASE_NAME = 'sitepilot_db';
    process.env.CLOUD_SQL_IAM_DB_USER = 'sitepilot-runtime@my-proj.iam';

    // 1. Start initialization (blocked on deferredOptions).
    const initCall = getPostgresPool();
    expect(mocks.connectorInstances).toHaveLength(1);

    // 2. Begin shutdown concurrently (plus a duplicate shutdown call).
    let shutdownSettled = false;
    const closeCall1 = closePostgresPool().then(() => {
      shutdownSettled = true;
    });
    const closeCall2 = closePostgresPool();

    // 3. A new getPostgresPool() call while closing must fail immediately with POOL_CLOSING.
    try {
      await getPostgresPool();
      expect.unreachable('Expected POOL_CLOSING');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabasePoolError);
      expect((err as DatabasePoolError).code).toBe('POOL_CLOSING');
    }

    // Flush microtasks to verify shutdown is still waiting on in-flight init.
    await Promise.resolve();
    expect(shutdownSettled).toBe(false);

    // 4. Resolve deferred initialization and verify orderly single teardown.
    resolveOptions({ stream: () => ({ mocked: true }) });
    const initializedPool = await initCall;
    expect(initializedPool).toBe(mocks.poolInstances[0]);

    await Promise.all([closeCall1, closeCall2]);
    expect(shutdownSettled).toBe(true);
    expect(mocks.poolInstances).toHaveLength(1);
    expect(mocks.connectorInstances).toHaveLength(1);
    expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
    expect(mocks.connectorInstances[0]?.close).toHaveBeenCalledTimes(1);
    expect(getActivePostgresPoolMode()).toBeNull();

    // Repeated shutdown after completion remains safe and does not re-close.
    await closePostgresPool();
    expect(mocks.poolInstances[0]?.end).toHaveBeenCalledTimes(1);
    expect(mocks.connectorInstances[0]?.close).toHaveBeenCalledTimes(1);
  });
});

describe('withVerifiedUserTransaction unit contract', () => {
  it('rejects blank, padded, control-char, or oversized UIDs before connecting', async () => {
    const connect = vi.fn();
    const fakePool = { connect } as unknown as Pool;

    for (const badUid of ['', '   ', ' uid', 'uid ', 'bad\0uid', 'a'.repeat(129)]) {
      await expect(
        withVerifiedUserTransaction(badUid, async () => 'ok', { pool: fakePool })
      ).rejects.toBeInstanceOf(InvalidTransactionUserError);
    }

    expect(connect).not.toHaveBeenCalled();
  });

  it('wraps pool.connect() rejection in safe TX_CONNECT_FAILED without leaking secrets or releasing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sensitiveSecret = 'postgresql://admin:ultra-secret@10.0.0.9:5432/db';
    const uid = 'firebase-uid-connect-fail';
    const connect = vi.fn(async () => {
      throw Object.assign(new Error(`connect failed for ${sensitiveSecret} (${uid})`), {
        code: 'ECONNREFUSED',
      });
    });
    const fakePool = { connect } as unknown as Pool;

    try {
      await withVerifiedUserTransaction(uid, async () => 'never', { pool: fakePool });
      expect.unreachable('Expected TX_CONNECT_FAILED');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabaseTransactionError);
      const txErr = err as DatabaseTransactionError;
      expect(txErr.code).toBe('TX_CONNECT_FAILED');
      expect(txErr.sqlState).toBeUndefined();
      expect(txErr.message).not.toContain('ultra-secret');
      expect(txErr.message).not.toContain(sensitiveSecret);
      expect(txErr.message).not.toContain(uid);
    }

    expect(errorSpy).toHaveBeenCalledWith('[postgres] Failed to acquire database connection:', {
      code: 'ECONNREFUSED',
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('ultra-secret');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(uid);
    errorSpy.mockRestore();
  });

  it('executes BEGIN, parameterized set_config with local=true, callback, COMMIT, and releases once', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    const result = await withVerifiedUserTransaction(
      'firebase-uid-123',
      async (txClient) => {
        expect(txClient).toBe(client);
        await txClient.query('SELECT 1');
        return 'done';
      },
      { pool }
    );

    expect(result).toBe('done');
    expect(query.mock.calls).toEqual([
      ['BEGIN'],
      ["SELECT set_config('app.current_user_id', $1, true)", ['firebase-uid-123']],
      ['SELECT 1'],
      ['COMMIT'],
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('destroys client on BEGIN failure without running ROLLBACK or leaking raw error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const query = vi.fn(async () => {
      throw Object.assign(new Error('broken-socket-secret'), { code: '08006' });
    });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    try {
      await withVerifiedUserTransaction('firebase-uid-begin-fail', async () => 'never', { pool });
      expect.unreachable('Expected TX_BEGIN_FAILED');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabaseTransactionError);
      const txErr = err as DatabaseTransactionError;
      expect(txErr.code).toBe('TX_BEGIN_FAILED');
      expect(txErr.sqlState).toBe('08006');
      expect(txErr.message).not.toContain('broken-socket-secret');
    }

    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('BEGIN');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
    errorSpy.mockRestore();
  });

  it('attempts ROLLBACK on COMMIT failure and returns safe TX_COMMIT_FAILED', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const query = vi.fn(async (sql: string) => {
      if (sql === 'COMMIT') {
        throw Object.assign(new Error('serialization-secret-detail'), { code: '40001' });
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    try {
      await withVerifiedUserTransaction('firebase-uid-commit-fail', async () => 'write-ok', {
        pool,
      });
      expect.unreachable('Expected TX_COMMIT_FAILED');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabaseTransactionError);
      const txErr = err as DatabaseTransactionError;
      expect(txErr.code).toBe('TX_COMMIT_FAILED');
      expect(txErr.sqlState).toBe('40001');
      expect(txErr.message).not.toContain('serialization-secret-detail');
    }

    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(undefined);
    errorSpy.mockRestore();
  });

  it('preserves TX_COMMIT_FAILED and destroys client when ROLLBACK also fails after COMMIT error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const query = vi.fn(async (sql: string) => {
      if (sql === 'COMMIT') {
        throw Object.assign(new Error('commit-drop'), { code: '08006' });
      }
      if (sql === 'ROLLBACK') {
        throw Object.assign(new Error('rollback-drop'), { code: '57P01' });
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    try {
      await withVerifiedUserTransaction('firebase-uid-commit-rb-fail', async () => 'write-ok', {
        pool,
      });
      expect.unreachable('Expected TX_COMMIT_FAILED');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabaseTransactionError);
      const txErr = err as DatabaseTransactionError;
      expect(txErr.code).toBe('TX_COMMIT_FAILED');
      expect(txErr.sqlState).toBe('08006');
    }

    expect(errorSpy).toHaveBeenCalledWith('[postgres] Failed to commit transaction:', {
      code: '08006',
    });
    expect(errorSpy).toHaveBeenCalledWith('[postgres] Transaction rollback failed:', {
      code: '57P01',
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
    errorSpy.mockRestore();
  });

  it('preserves original callback error when ROLLBACK also fails and destroys dirty client', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const callbackError = new Error('ORIGINAL_DOMAIN_ERROR');
    const query = vi.fn(async (sql: string) => {
      if (sql === 'ROLLBACK') {
        throw Object.assign(new Error('rollback-connection-lost'), { code: '57P01' });
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    await expect(
      withVerifiedUserTransaction(
        'firebase-uid-456',
        async () => {
          throw callbackError;
        },
        { pool }
      )
    ).rejects.toBe(callbackError);

    expect(errorSpy).toHaveBeenCalledWith('[postgres] Transaction rollback failed:', {
      code: '57P01',
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
    errorSpy.mockRestore();
  });

  it('wraps set_config failure in safe DatabaseTransactionError without leaking UID', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sensitiveUid = 'uid-secret-999';
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('set_config')) {
        throw Object.assign(new Error(`failed for ${sensitiveUid}`), { code: '42501' });
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    try {
      await withVerifiedUserTransaction(sensitiveUid, async () => 'never', { pool });
      expect.unreachable('Expected DatabaseTransactionError');
    } catch (err) {
      expect(err).toBeInstanceOf(DatabaseTransactionError);
      const txErr = err as DatabaseTransactionError;
      expect(txErr.code).toBe('TX_RLS_CONTEXT_FAILED');
      expect(txErr.sqlState).toBe('42501');
      expect(txErr.message).not.toContain(sensitiveUid);
    }

    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
