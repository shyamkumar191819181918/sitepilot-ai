import type { Pool, PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isPostgresConfigured: vi.fn(),
  getFirebaseAdminAuth: vi.fn(),
}));

vi.mock('@/lib/env/server', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env/server')>('@/lib/env/server');
  return { ...actual, isPostgresConfigured: mocks.isPostgresConfigured };
});

vi.mock('@/lib/firebase/admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/admin')>(
    '@/lib/firebase/admin'
  );
  return { ...actual, getFirebaseAdminAuth: mocks.getFirebaseAdminAuth };
});

import {
  DatabaseOperationError,
  extractPostgresSqlState,
  extractSafeDatabaseLogCode,
  mapPostgresError,
} from '@/lib/db/errors';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import {
  AccountRevocationError,
  archiveAccountForUser,
  getProfileRepository,
  PostgresProfileRepository,
  ProfileArchivedError,
  ProfileNotFoundError,
  ProfileValidationError,
  validateAndNormalizeDisplayName,
} from '@/lib/db/profile-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';

function makeProfileRow(overrides?: Partial<{
  id: string;
  display_name: string | null;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}>) {
  return {
    id: overrides?.id ?? 'firebase-uid-123',
    display_name: overrides && 'display_name' in overrides ? overrides.display_name! : 'Alice Example',
    created_at: overrides?.created_at ?? new Date('2026-12-01T00:00:00.000Z'),
    updated_at: overrides?.updated_at ?? new Date('2026-12-01T00:00:00.000Z'),
    archived_at: overrides && 'archived_at' in overrides ? overrides.archived_at! : null,
  };
}

function makeMockClient(handler: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    return handler(sql, params);
  });
  const release = vi.fn();
  const client = { query, release } as unknown as PoolClient;
  const pool = {
    connect: vi.fn(async () => client),
  } as unknown as Pool;
  return { client, pool, query, release, calls };
}

describe('PostgreSQL safe error mapping', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('extracts strict 5-character SQLSTATE codes only', () => {
    expect(extractPostgresSqlState({ code: '23505' })).toBe('23505');
    expect(extractPostgresSqlState({ code: '22P02' })).toBe('22P02');
    expect(extractPostgresSqlState({ code: '40P01' })).toBe('40P01');
    expect(extractPostgresSqlState({ code: 'ECONNREFUSED' })).toBeUndefined();
    expect(extractPostgresSqlState({ code: '23505; DROP TABLE' })).toBeUndefined();
    expect(extractPostgresSqlState(new Error('raw'))).toBeUndefined();
  });

  it('extracts sanitized uppercase log codes only', () => {
    expect(extractSafeDatabaseLogCode({ code: 'ECONNREFUSED' })).toBe('ECONNREFUSED');
    expect(extractSafeDatabaseLogCode({ code: '23503' })).toBe('23503');
    expect(extractSafeDatabaseLogCode({ code: 'auth/internal-error' })).toBe('UNKNOWN');
    expect(extractSafeDatabaseLogCode({ code: 'secret-token-123' })).toBe('UNKNOWN');
  });

  it.each([
    ['23505', 'UNIQUE_CONFLICT', false],
    ['23001', 'FOREIGN_KEY_CONFLICT', false],
    ['23503', 'FOREIGN_KEY_CONFLICT', false],
    ['23514', 'CHECK_VIOLATION', false],
    ['23502', 'NOT_NULL_VIOLATION', false],
    ['42501', 'PERMISSION_DENIED', false],
    ['22P02', 'INVALID_INPUT_SYNTAX', false],
    ['40001', 'SERIALIZATION_FAILURE', true],
    ['40P01', 'DEADLOCK_DETECTED', true],
  ])('maps SQLSTATE %s to %s (retryable=%s)', (sqlState, expectedCode, expectedRetryable) => {
    const raw = Object.assign(
      new Error('DETAIL: Key (id)=(firebase-secret-uid) postgres://user:pass@host/db'),
      { code: sqlState }
    );
    const mapped = mapPostgresError(raw, 'profile.ensure');

    expect(mapped).toBeInstanceOf(DatabaseOperationError);
    expect(mapped.code).toBe(expectedCode);
    expect(mapped.sqlState).toBe(sqlState);
    expect(mapped.retryable).toBe(expectedRetryable);
    expect(mapped.message).not.toContain('firebase-secret-uid');
    expect(mapped.message).not.toContain('postgres://');

    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).toContain('profile.ensure');
    expect(logged).toContain(sqlState);
    expect(logged).not.toContain('firebase-secret-uid');
    expect(logged).not.toContain('postgres://');
    expect(logged).not.toContain('pass@host');
  });

  it('maps unknown driver errors to DB_UNAVAILABLE without leaking secrets', () => {
    const raw = Object.assign(
      new Error('password authentication failed for user alice@example.com'),
      { code: 'ECONNRESET' }
    );
    const mapped = mapPostgresError(raw, 'profile.findById');
    expect(mapped.code).toBe('DB_UNAVAILABLE');
    expect(mapped.retryable).toBe(true);
    expect(mapped.sqlState).toBeUndefined();
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).toContain('ECONNRESET');
    expect(logged).not.toContain('alice@example.com');
    expect(logged).not.toContain('password');
  });

  it('sanitizes unexpected operation labels before logging', () => {
    mapPostgresError({ code: '23505' }, 'SELECT * FROM profiles WHERE id=secret');
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).toContain('(unknown)');
    expect(logged).not.toContain('SELECT');
    expect(logged).not.toContain('secret');
  });
});

describe('validateAndNormalizeDisplayName', () => {
  it('trims valid names and converts empty/whitespace/null/undefined to null', () => {
    expect(validateAndNormalizeDisplayName('  Alice  ')).toBe('Alice');
    expect(validateAndNormalizeDisplayName('   ')).toBeNull();
    expect(validateAndNormalizeDisplayName('')).toBeNull();
    expect(validateAndNormalizeDisplayName(null)).toBeNull();
    expect(validateAndNormalizeDisplayName(undefined)).toBeNull();
    expect(validateAndNormalizeDisplayName('A'.repeat(80))).toBe('A'.repeat(80));
  });

  it('rejects names longer than 80 characters and NUL/control characters', () => {
    expect(() => validateAndNormalizeDisplayName('A'.repeat(81))).toThrow(ProfileValidationError);
    expect(() => validateAndNormalizeDisplayName('Alice\0Bob')).toThrow(ProfileValidationError);
    expect(() => validateAndNormalizeDisplayName('Alice\nBob')).toThrow(ProfileValidationError);
    expect(() => validateAndNormalizeDisplayName('Alice\u001f')).toThrow(ProfileValidationError);
    expect(() => validateAndNormalizeDisplayName('Alice\u007f')).toThrow(ProfileValidationError);
    expect(() => validateAndNormalizeDisplayName(123 as unknown as string)).toThrow(
      ProfileValidationError
    );
  });
});

describe('getProfileRepository factory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws DatabaseNotConfiguredError when PostgreSQL is not configured', () => {
    mocks.isPostgresConfigured.mockReturnValue(false);
    expect(() => getProfileRepository()).toThrow(DatabaseNotConfiguredError);
  });

  it('returns PostgresProfileRepository when PostgreSQL is configured', () => {
    mocks.isPostgresConfigured.mockReturnValue(true);
    expect(getProfileRepository()).toBeInstanceOf(PostgresProfileRepository);
  });
});

describe('PostgresProfileRepository', () => {
  const repo = new PostgresProfileRepository();

  it('rejects invalid UIDs before touching the database', async () => {
    const { pool, query } = makeMockClient(async () => ({ rows: [] }));
    await expect(repo.ensureProfile({ userId: '' }, { pool })).rejects.toBeInstanceOf(
      InvalidTransactionUserError
    );
    await expect(repo.findByIdForUser('  spaced  ', { pool })).rejects.toBeInstanceOf(
      InvalidTransactionUserError
    );
    await expect(repo.archiveForUser('bad\0uid', { pool })).rejects.toBeInstanceOf(
      InvalidTransactionUserError
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('creates a new profile idempotently via INSERT ... ON CONFLICT DO NOTHING with no email field', async () => {
    const row = makeProfileRow({ display_name: 'Alice' });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql.includes('INSERT INTO profiles')) return { rows: [row] };
      return { rows: [] };
    });

    const profile = await repo.ensureProfile({ userId: 'firebase-uid-123', displayName: '  Alice  ' }, { pool });

    expect(profile).toEqual({
      id: 'firebase-uid-123',
      displayName: 'Alice',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      archivedAt: null,
    });
    expect('email' in profile).toBe(false);
    expect(calls.some((c) => c.sql.includes('ON CONFLICT (id) DO NOTHING'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('UPDATE profiles'))).toBe(false);
    expect(calls.some((c) => c.sql.toUpperCase().includes('DELETE'))).toBe(false);
  });

  it('backfills NULL display_name on an active existing profile when verified name is provided', async () => {
    const row = makeProfileRow({ display_name: 'Verified Name' });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql.includes('INSERT INTO profiles')) return { rows: [] };
      if (sql.includes('UPDATE profiles')) return { rows: [row] };
      return { rows: [] };
    });

    const profile = await repo.ensureProfile(
      { userId: 'firebase-uid-123', displayName: 'Verified Name' },
      { pool }
    );
    expect(profile.displayName).toBe('Verified Name');
    const updateCall = calls.find((c) => c.sql.includes('UPDATE profiles'));
    expect(updateCall?.sql).toContain('display_name IS NULL');
    expect(updateCall?.sql).toContain('archived_at IS NULL');
    expect(updateCall?.sql).toContain('WHERE id = $1');
  });

  it('preserves existing customized display name and avoids UPDATE when input name is null', async () => {
    const row = makeProfileRow({ display_name: 'Custom Name' });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql.includes('INSERT INTO profiles')) return { rows: [] };
      if (sql.includes('SELECT id, display_name')) return { rows: [row] };
      return { rows: [] };
    });

    const profile = await repo.ensureProfile(
      { userId: 'firebase-uid-123', displayName: '   ' },
      { pool }
    );
    expect(profile.displayName).toBe('Custom Name');
    expect(calls.some((c) => c.sql.includes('UPDATE profiles'))).toBe(false);
  });

  it('rejects archived profiles in ensureProfile without modifying them', async () => {
    const archivedRow = makeProfileRow({
      display_name: 'Original',
      archived_at: new Date('2026-12-05T00:00:00.000Z'),
    });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql.includes('INSERT INTO profiles')) return { rows: [] };
      if (sql.includes('UPDATE profiles')) return { rows: [] };
      if (sql.includes('SELECT id, display_name')) return { rows: [archivedRow] };
      return { rows: [] };
    });

    await expect(
      repo.ensureProfile({ userId: 'firebase-uid-123', displayName: 'New Name' }, { pool })
    ).rejects.toBeInstanceOf(ProfileArchivedError);

    const updateCall = calls.find((c) => c.sql.includes('UPDATE profiles'));
    expect(updateCall?.sql).toContain('archived_at IS NULL');
  });

  it('skips UPDATE in updateDisplayNameForUser when normalized name is unchanged', async () => {
    const row = makeProfileRow({ display_name: 'Alice' });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql.includes('set_config')) {
        return { rows: [] };
      }
      if (sql.includes('FOR UPDATE')) return { rows: [row] };
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const profile = await repo.updateDisplayNameForUser(
      { userId: 'firebase-uid-123', displayName: '  Alice  ' },
      { pool }
    );
    expect(profile.displayName).toBe('Alice');
    expect(calls.some((c) => c.sql.includes('UPDATE profiles'))).toBe(false);
  });

  it('rejects updateDisplayNameForUser for archived or missing profiles', async () => {
    const archived = makeProfileRow({ archived_at: new Date('2026-12-05T00:00:00.000Z') });
    const archivedMock = makeMockClient(async (sql) => {
      if (sql.includes('FOR UPDATE')) return { rows: [archived] };
      return { rows: [] };
    });
    await expect(
      repo.updateDisplayNameForUser(
        { userId: 'firebase-uid-123', displayName: 'Bob' },
        { pool: archivedMock.pool }
      )
    ).rejects.toBeInstanceOf(ProfileArchivedError);

    const missingMock = makeMockClient(async () => ({ rows: [] }));
    await expect(
      repo.updateDisplayNameForUser(
        { userId: 'firebase-uid-123', displayName: 'Bob' },
        { pool: missingMock.pool }
      )
    ).rejects.toBeInstanceOf(ProfileNotFoundError);
  });

  it('soft-archives profiles idempotently without hard DELETE', async () => {
    const archivedRow = makeProfileRow({
      archived_at: new Date('2026-12-06T00:00:00.000Z'),
    });
    const { pool, calls } = makeMockClient(async (sql) => {
      if (sql.includes('SET archived_at = NOW()')) return { rows: [] };
      if (sql.includes('SELECT id, display_name')) return { rows: [archivedRow] };
      return { rows: [] };
    });

    const result = await repo.archiveForUser('firebase-uid-123', { pool });
    expect(result.archivedAt).toBe('2026-12-06T00:00:00.000Z');
    expect(calls.some((c) => c.sql.toUpperCase().includes('DELETE'))).toBe(false);
    expect(calls.some((c) => c.sql.includes('AND archived_at IS NULL'))).toBe(true);
  });

  it('supports shared PoolClient without issuing nested BEGIN/COMMIT/ROLLBACK', async () => {
    const row = makeProfileRow({ display_name: 'Shared Tx' });
    const { client, calls } = makeMockClient(async (sql) => {
      if (sql.includes('SELECT id, display_name')) return { rows: [row] };
      return { rows: [] };
    });

    const found = await repo.findByIdForUser('firebase-uid-123', { client });
    expect(found?.displayName).toBe('Shared Tx');
    expect(calls.map((c) => c.sql.trim())).not.toContain('BEGIN');
    expect(calls.map((c) => c.sql.trim())).not.toContain('COMMIT');
    expect(calls.map((c) => c.sql.trim())).not.toContain('ROLLBACK');
  });
});

describe('archiveAccountForUser orchestration', () => {
  it('archives profile first, then revokes Firebase refresh tokens', async () => {
    const order: string[] = [];
    const archived = {
      id: 'firebase-uid-123',
      displayName: 'Alice',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
      archivedAt: '2026-12-02T00:00:00.000Z',
    };
    const archiveForUser = vi.fn(async () => {
      order.push('archive');
      return archived;
    });
    const revokeRefreshTokens = vi.fn(async () => {
      order.push('revoke');
    });

    const result = await archiveAccountForUser('firebase-uid-123', {
      profileRepository: { archiveForUser },
      revokeRefreshTokens,
    });

    expect(order).toEqual(['archive', 'revoke']);
    expect(result).toEqual({ profile: archived, tokensRevoked: true });
    expect(revokeRefreshTokens).toHaveBeenCalledWith('firebase-uid-123');
  });

  it('retains archived state and throws safe AccountRevocationError when revocation fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const archiveForUser = vi.fn(async () => ({
        id: 'sensitive-uid-999',
        displayName: 'Alice',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
        archivedAt: '2026-12-02T00:00:00.000Z',
      }));
      const revokeRefreshTokens = vi.fn(async () => {
        throw Object.assign(new Error('raw firebase error for sensitive-uid-999'), {
          code: 'auth/internal-error',
        });
      });

      await expect(
        archiveAccountForUser('sensitive-uid-999', {
          profileRepository: { archiveForUser },
          revokeRefreshTokens,
        })
      ).rejects.toBeInstanceOf(AccountRevocationError);

      expect(archiveForUser).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(errorSpy.mock.calls);
      expect(logged).not.toContain('sensitive-uid-999');
      expect(logged).not.toContain('raw firebase error');
      expect(logged).not.toContain('auth/internal-error');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
