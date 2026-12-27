import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isPostgresConfigured: vi.fn(),
}));

vi.mock('@/lib/env/server', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env/server')>('@/lib/env/server');
  return { ...actual, isPostgresConfigured: mocks.isPostgresConfigured };
});

import { DatabaseOperationError } from '@/lib/db/errors';
import { ProfileArchivedError, ProfileNotFoundError } from '@/lib/db/profile-repository';
import { DatabaseNotConfiguredError, getSiteRepository } from '@/lib/db/repository';
import {
  assertValidSiteId,
  PostgresSiteRepository,
  SiteArchivedError,
  SiteConflictError,
  SiteValidationError,
  validateAndNormalizeSiteName,
  validateAndNormalizeSiteUrl,
} from '@/lib/db/site-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';
import { createSiteSchema, updateSiteSchema } from '@/lib/validation/schemas';

const USER_ID = 'firebase-uid-alice';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SITE_ID = '22222222-2222-4222-8222-222222222222';

function makeProfileRow(overrides?: { id?: string; archived_at?: Date | null }) {
  return {
    id: overrides?.id ?? USER_ID,
    archived_at: overrides && 'archived_at' in overrides ? overrides.archived_at : null,
  };
}

function makeSiteRow(
  overrides?: Partial<{
    id: string;
    user_id: string;
    name: string;
    canonical_url: string;
    created_at: Date;
    updated_at: Date;
    archived_at: Date | null;
  }>
) {
  return {
    id: overrides?.id ?? SITE_ID,
    user_id: overrides?.user_id ?? USER_ID,
    name: overrides?.name ?? 'Example Site',
    canonical_url: overrides?.canonical_url ?? 'https://example.com/',
    created_at: overrides?.created_at ?? new Date('2026-12-01T00:00:00.000Z'),
    updated_at: overrides?.updated_at ?? new Date('2026-12-01T00:00:00.000Z'),
    archived_at: overrides && 'archived_at' in overrides ? overrides.archived_at! : null,
  };
}

function makeMockPool(handler: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SAVEPOINT') ||
      sql.startsWith('RELEASE SAVEPOINT') ||
      sql.startsWith('ROLLBACK TO SAVEPOINT') ||
      sql.includes('set_config')
    ) {
      return { rows: [] };
    }
    return handler(sql, params);
  });
  const release = vi.fn();
  const client = { query, release } as unknown as PoolClient;
  const pool = {
    connect: vi.fn(async () => client),
  } as unknown as Pool;
  return { pool, client, query, release, calls };
}

describe('Site validation schemas and helpers', () => {
  it('validates createSiteSchema and updateSiteSchema strictly', () => {
    expect(createSiteSchema.safeParse({ name: '  Example  ', url: 'https://example.com' })).toEqual({
      success: true,
      data: { name: 'Example', url: 'https://example.com' },
    });
    expect(createSiteSchema.safeParse({ name: 'A', url: 'https://example.com' }).success).toBe(false);
    expect(
      createSiteSchema.safeParse({ name: 'A'.repeat(101), url: 'https://example.com' }).success
    ).toBe(false);
    expect(
      createSiteSchema.safeParse({ name: 'Bad\0Name', url: 'https://example.com' }).success
    ).toBe(false);
    expect(
      createSiteSchema.safeParse({ name: 'Bad\nName', url: 'https://example.com' }).success
    ).toBe(false);
    expect(
      createSiteSchema.safeParse({ name: '  \tOk  ', url: 'https://example.com' }).success
    ).toBe(false);
    expect(
      createSiteSchema.safeParse({
        name: 'Example',
        url: 'https://example.com',
        userId: 'attacker',
      }).success
    ).toBe(false);
    expect(
      createSiteSchema.safeParse({
        name: 'Example',
        url: 'https://example.com',
        archivedAt: null,
      }).success
    ).toBe(false);

    expect(updateSiteSchema.safeParse({ name: '  Renamed  ' })).toEqual({
      success: true,
      data: { name: 'Renamed' },
    });
    expect(updateSiteSchema.safeParse({}).success).toBe(false);
    expect(updateSiteSchema.safeParse({ name: 'Ok', extra: true }).success).toBe(false);
    expect(updateSiteSchema.safeParse({ name: 'Ok', archivedAt: '2026-01-01' }).success).toBe(false);
    expect(updateSiteSchema.safeParse({ name: 'Ok\u007f' }).success).toBe(false);
  });

  it('validates site IDs, names, and URLs in repository helpers', () => {
    expect(assertValidSiteId(SITE_ID)).toBe(SITE_ID);
    expect(() => assertValidSiteId('not-a-uuid')).toThrow(SiteValidationError);

    expect(validateAndNormalizeSiteName('  Site A  ')).toBe('Site A');
    expect(() => validateAndNormalizeSiteName('x')).toThrow(SiteValidationError);
    expect(() => validateAndNormalizeSiteName('x'.repeat(101))).toThrow(SiteValidationError);
    expect(() => validateAndNormalizeSiteName('a\0b')).toThrow(SiteValidationError);

    expect(validateAndNormalizeSiteUrl('https://example.com/path#frag')).toBe(
      'https://example.com/path'
    );
    expect(() => validateAndNormalizeSiteUrl('http://127.0.0.1')).toThrow(SiteValidationError);
  });
});

describe('getSiteRepository factory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws DatabaseNotConfiguredError when PostgreSQL is not configured', () => {
    mocks.isPostgresConfigured.mockReturnValue(false);
    expect(() => getSiteRepository()).toThrow(DatabaseNotConfiguredError);
  });

  it('returns PostgresSiteRepository when PostgreSQL is configured', () => {
    mocks.isPostgresConfigured.mockReturnValue(true);
    expect(getSiteRepository()).toBeInstanceOf(PostgresSiteRepository);
  });
});

describe('PostgresSiteRepository', () => {
  const repo = new PostgresSiteRepository();

  it('rejects invalid UIDs and UUIDs before querying the database', async () => {
    const { pool, query } = makeMockPool(async () => ({ rows: [] }));
    await expect(repo.listByUser('   ', { pool })).rejects.toBeInstanceOf(
      InvalidTransactionUserError
    );
    await expect(repo.findByIdForUser('bad-uuid', USER_ID, { pool })).rejects.toBeInstanceOf(
      SiteValidationError
    );
    await expect(repo.archiveForUser('bad-uuid', USER_ID, { pool })).rejects.toBeInstanceOf(
      SiteValidationError
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('enforces missing and archived profile checks inside the transaction', async () => {
    const missingMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [] };
      return { rows: [] };
    });
    await expect(repo.listByUser(USER_ID, { pool: missingMock.pool })).rejects.toBeInstanceOf(
      ProfileNotFoundError
    );

    const archivedMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) {
        return { rows: [makeProfileRow({ archived_at: new Date('2026-12-02T00:00:00.000Z') })] };
      }
      return { rows: [] };
    });
    await expect(
      repo.createForUser(
        { userId: USER_ID, name: 'Example', canonicalUrl: 'https://example.com' },
        { pool: archivedMock.pool }
      )
    ).rejects.toBeInstanceOf(ProfileArchivedError);
    expect(
      archivedMock.calls.some((c) => c.sql.includes('FROM profiles') && c.sql.includes('FOR SHARE'))
    ).toBe(true);
  });

  it('listByUser hides archived rows by default and includes them when includeArchived=true', async () => {
    const activeRow = makeSiteRow();
    const archivedRow = makeSiteRow({
      id: OTHER_SITE_ID,
      archived_at: new Date('2026-12-05T00:00:00.000Z'),
    });

    const activeMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      expect(sql).toContain('WHERE user_id = $1');
      expect(sql).toContain('archived_at IS NULL');
      expect(sql).toContain('ORDER BY created_at DESC, id DESC');
      return { rows: [activeRow] };
    });
    const activeSites = await repo.listByUser(USER_ID, { pool: activeMock.pool });
    expect(activeSites).toHaveLength(1);
    expect(activeSites[0]?.archivedAt).toBeNull();

    const allMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      expect(sql).toContain('WHERE user_id = $1');
      expect(sql).not.toContain('archived_at IS NULL');
      return { rows: [activeRow, archivedRow] };
    });
    const allSites = await repo.listByUser(USER_ID, { pool: allMock.pool, includeArchived: true });
    expect(allSites).toHaveLength(2);
    expect(allSites[1]?.archivedAt).toBe('2026-12-05T00:00:00.000Z');
  });

  it('findByIdForUser enforces ownership and hides archived sites by default', async () => {
    const mock = makeMockPool(async (sql, params) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      expect(sql).toContain('WHERE id = $1');
      expect(sql).toContain('AND user_id = $2');
      expect(sql).toContain('AND archived_at IS NULL');
      expect(params).toEqual([SITE_ID, USER_ID]);
      return { rows: [] };
    });

    const result = await repo.findByIdForUser(SITE_ID, USER_ID, { pool: mock.pool });
    expect(result).toBeNull();
  });

  it('createForUser uses parameterized INSERT and distinguishes active vs archived duplicates', async () => {
    const createdRow = makeSiteRow({ canonical_url: 'https://example.com/' });
    const createMock = makeMockPool(async (sql, params) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('INSERT INTO sites')) {
        expect(sql).toContain('ON CONFLICT (user_id, canonical_url) DO NOTHING');
        expect(params).toEqual([USER_ID, 'Example Site', 'https://example.com/']);
        return { rows: [createdRow] };
      }
      return { rows: [] };
    });
    const created = await repo.createForUser(
      { userId: USER_ID, name: '  Example Site  ', canonicalUrl: 'https://example.com/#hash' },
      { pool: createMock.pool }
    );
    expect(created.canonicalUrl).toBe('https://example.com/');

    const activeDupMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('INSERT INTO sites')) return { rows: [] };
      if (sql.includes('WHERE user_id = $1') && sql.includes('AND canonical_url = $2')) {
        return { rows: [makeSiteRow()] };
      }
      return { rows: [] };
    });
    await expect(
      repo.createForUser(
        { userId: USER_ID, name: 'Dup', canonicalUrl: 'https://example.com' },
        { pool: activeDupMock.pool }
      )
    ).rejects.toBeInstanceOf(SiteConflictError);

    const archivedDupMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('INSERT INTO sites')) return { rows: [] };
      if (sql.includes('WHERE user_id = $1') && sql.includes('AND canonical_url = $2')) {
        return { rows: [makeSiteRow({ archived_at: new Date('2026-12-03T00:00:00.000Z') })] };
      }
      return { rows: [] };
    });
    await expect(
      repo.createForUser(
        { userId: USER_ID, name: 'Archived Dup', canonicalUrl: 'https://example.com' },
        { pool: archivedDupMock.pool }
      )
    ).rejects.toBeInstanceOf(SiteArchivedError);
  });

  it('updateForUser rejects archived sites, skips no-op UPDATEs, and resolves 23505 URL collisions', async () => {
    const archivedMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('FOR UPDATE')) {
        return { rows: [makeSiteRow({ archived_at: new Date('2026-12-04T00:00:00.000Z') })] };
      }
      return { rows: [] };
    });
    await expect(
      repo.updateForUser({ siteId: SITE_ID, userId: USER_ID, name: 'New Name' }, { pool: archivedMock.pool })
    ).rejects.toBeInstanceOf(SiteArchivedError);

    const noopMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('FOR UPDATE')) return { rows: [makeSiteRow()] };
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const noopResult = await repo.updateForUser(
      { siteId: SITE_ID, userId: USER_ID, name: '  Example Site  ' },
      { pool: noopMock.pool }
    );
    expect(noopResult?.name).toBe('Example Site');
    expect(noopMock.calls.some((c) => c.sql.includes('UPDATE sites'))).toBe(false);

    const collisionMock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('FOR UPDATE')) return { rows: [makeSiteRow()] };
      if (sql.includes('UPDATE sites')) {
        throw Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'idx_sites_user_canonical_url',
        });
      }
      if (sql.includes('WHERE user_id = $1') && sql.includes('AND canonical_url = $2')) {
        return { rows: [makeSiteRow({ id: OTHER_SITE_ID, canonical_url: 'https://taken.example/' })] };
      }
      return { rows: [] };
    });
    await expect(
      repo.updateForUser(
        { siteId: SITE_ID, userId: USER_ID, canonicalUrl: 'https://taken.example' },
        { pool: collisionMock.pool }
      )
    ).rejects.toBeInstanceOf(SiteConflictError);
    expect(
      collisionMock.calls.some((c) => c.sql.includes('ROLLBACK TO SAVEPOINT sp_site_update'))
    ).toBe(true);
  });

  it('releases savepoint cleanly without rolling it back when UPDATE unexpectedly returns zero rows (L-1)', async () => {
    const emptyUpdateMock = makeMockPool(async (sql) => {
      if (sql.includes("current_setting('app.current_user_id'")) {
        return { rows: [{ current_uid: USER_ID }] };
      }
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('FOR UPDATE')) return { rows: [makeSiteRow()] };
      if (sql.includes('UPDATE sites')) return { rows: [] };
      return { rows: [] };
    });

    await expect(
      repo.updateForUser(
        { siteId: SITE_ID, userId: USER_ID, name: 'Updated Name' },
        { client: emptyUpdateMock.client }
      )
    ).rejects.toBeInstanceOf(SiteArchivedError);

    const sqlStatements = emptyUpdateMock.calls.map((c) => c.sql.trim());
    const savepointIdx = sqlStatements.indexOf('SAVEPOINT sp_site_update');
    const releaseIdx = sqlStatements.indexOf('RELEASE SAVEPOINT sp_site_update');
    expect(savepointIdx).toBeGreaterThan(-1);
    expect(releaseIdx).toBeGreaterThan(savepointIdx);
    expect(sqlStatements).not.toContain('ROLLBACK TO SAVEPOINT sp_site_update');
    expect(sqlStatements).not.toContain('ROLLBACK');
  });

  it('archiveForUser is idempotent, preserves original timestamps, and never issues DELETE', async () => {
    const originalArchived = new Date('2026-12-06T12:00:00.000Z');
    const mock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('SET archived_at = NOW()')) return { rows: [] };
      if (sql.includes('FROM sites')) {
        return { rows: [makeSiteRow({ archived_at: originalArchived, updated_at: originalArchived })] };
      }
      return { rows: [] };
    });

    const result = await repo.archiveForUser(SITE_ID, USER_ID, { pool: mock.pool });
    expect(result?.archivedAt).toBe('2026-12-06T12:00:00.000Z');
    expect(result?.updatedAt).toBe('2026-12-06T12:00:00.000Z');
    expect(mock.calls.some((c) => c.sql.toUpperCase().includes('DELETE'))).toBe(false);
  });

  it('verifies supplied PoolClient matches UID and issues no nested BEGIN/COMMIT/ROLLBACK', async () => {
    const wrongCtx = makeMockPool(async (sql) => {
      if (sql.includes("current_setting('app.current_user_id'")) {
        return { rows: [{ current_uid: 'different-user' }] };
      }
      return { rows: [] };
    });
    await expect(
      repo.listByUser(USER_ID, { client: wrongCtx.client })
    ).rejects.toBeInstanceOf(InvalidTransactionUserError);
    expect(wrongCtx.calls.some((c) => c.sql.includes('FROM sites'))).toBe(false);

    const okCtx = makeMockPool(async (sql) => {
      if (sql.includes("current_setting('app.current_user_id'")) {
        return { rows: [{ current_uid: USER_ID }] };
      }
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      return { rows: [makeSiteRow()] };
    });
    const sites = await repo.listByUser(USER_ID, { client: okCtx.client });
    expect(sites).toHaveLength(1);
    expect(okCtx.calls.map((c) => c.sql.trim())).not.toContain('BEGIN');
    expect(okCtx.calls.map((c) => c.sql.trim())).not.toContain('COMMIT');
    expect(okCtx.calls.map((c) => c.sql.trim())).not.toContain('ROLLBACK');
  });

  it('maps unrelated 23505 constraint errors to DatabaseOperationError without claiming URL collision', async () => {
    const mock = makeMockPool(async (sql) => {
      if (sql.includes('FROM profiles')) return { rows: [makeProfileRow()] };
      if (sql.includes('INSERT INTO sites')) {
        throw Object.assign(new Error('other unique violation'), {
          code: '23505',
          constraint: 'some_other_unique_idx',
        });
      }
      return { rows: [] };
    });
    await expect(
      repo.createForUser(
        { userId: USER_ID, name: 'Example', canonicalUrl: 'https://example.com' },
        { pool: mock.pool }
      )
    ).rejects.toBeInstanceOf(DatabaseOperationError);
  });
});
