/**
 * Disposable PostgreSQL 18 integration tests (ADR-0002 Task 4A).
 *
 * Reproducing locally with Docker + Flyway 13.14.0 (use temporary credentials only):
 *   1. Create an isolated Docker network and start `postgres:18-alpine` bound to
 *      127.0.0.1:<PORT>:5432 with an admin user and disposable database.
 *   2. Run `flyway/flyway:13.14.0` mounting `sql/migrations:/flyway/sql:ro` with:
 *      `-sqlMigrationPrefix= -sqlMigrationSeparator=_ -sqlMigrationSuffixes=.sql`
 *      `-validateMigrationNaming=true migrate validate` (applies 0001..0003).
 *   3. Create a non-owner runtime role with:
 *      `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT`
 *      and `GRANT USAGE ON SCHEMA public` + `SELECT, INSERT, UPDATE, DELETE ON profiles`.
 *   4. Run:
 *      TEST_DATABASE_URL="postgresql://<ADMIN_USER>:<ADMIN_PW>@127.0.0.1:<PORT>/<DB>" \
 *      TEST_RUNTIME_DATABASE_URL="postgresql://<RUNTIME_USER>:<RUNTIME_PW>@127.0.0.1:<PORT>/<DB>" \
 *      npx vitest run tests/integration/postgres-rls-foundation.test.ts
 *   5. Stop and remove the disposable container and isolated network afterwards.
 *
 * NOTE: Currently verifies RLS isolation on `public.profiles` only. Remaining
 * 10 application tables are covered in Task 4B repository integration tests.
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closePostgresPool, getPostgresPool } from '@/lib/db/postgres';
import {
  InvalidTransactionUserError,
  withVerifiedUserTransaction,
} from '@/lib/db/transaction';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const TEST_RUNTIME_DATABASE_URL = process.env.TEST_RUNTIME_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)('PostgreSQL 18 integration — ADR-0002 foundation', () => {
  const savedDbUrl = process.env.DATABASE_URL;
  const savedPoolMax = process.env.CLOUD_SQL_POOL_MAX;

  beforeAll(async () => {
    await closePostgresPool();
    vi.stubEnv('NODE_ENV', 'test');
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.CLOUD_SQL_POOL_MAX = '2';
  });

  afterAll(async () => {
    await closePostgresPool();
    vi.unstubAllEnvs();
    if (savedDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDbUrl;
    if (savedPoolMax === undefined) delete process.env.CLOUD_SQL_POOL_MAX;
    else process.env.CLOUD_SQL_POOL_MAX = savedPoolMax;
  });

  it('sets transaction-local app.current_user_id and clears it after COMMIT (deterministic max=1 pool)', async () => {
    const singleClientPool = new Pool({
      connectionString: TEST_DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 3000,
    });

    try {
      const uid = 'firebase-user-alpha-001';
      const seenInside = await withVerifiedUserTransaction(
        uid,
        async (client) => {
          const res = await client.query<{ current_uid: string | null }>(
            "SELECT current_setting('app.current_user_id', true) AS current_uid"
          );
          return res.rows[0]?.current_uid ?? null;
        },
        { pool: singleClientPool }
      );

      expect(seenInside).toBe(uid);

      // max: 1 guarantees this query reuses the exact released client post-COMMIT.
      const afterCommit = await singleClientPool.query<{ current_uid: string | null }>(
        "SELECT current_setting('app.current_user_id', true) AS current_uid"
      );
      expect(afterCommit.rows[0]?.current_uid || null).toBeNull();
    } finally {
      await singleClientPool.end();
    }
  });

  it('binds UID strictly as a SQL parameter (resists SQL injection strings)', async () => {
    const trickyUid = "user'; DROP TABLE profiles; --";
    const result = await withVerifiedUserTransaction(trickyUid, async (client) => {
      const settingRes = await client.query<{ current_uid: string | null }>(
        "SELECT current_setting('app.current_user_id', true) AS current_uid"
      );
      const tableCheck = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public.profiles') IS NOT NULL AS exists"
      );
      return {
        currentUid: settingRes.rows[0]?.current_uid ?? null,
        profilesExists: tableCheck.rows[0]?.exists ?? false,
      };
    });

    expect(result.currentUid).toBe(trickyUid);
    expect(result.profilesExists).toBe(true);
  });

  it('rolls back database writes on callback error and releases the client even with max=1', async () => {
    const singleClientPool = new Pool({
      connectionString: TEST_DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 3000,
    });

    const rolledBackUid = 'firebase-rollback-user-001';
    const expectedErr = new Error('SIMULATED_FAILURE');

    try {
      await expect(
        withVerifiedUserTransaction(
          rolledBackUid,
          async (client) => {
            await client.query(
              'INSERT INTO profiles (id, display_name) VALUES ($1, $2)',
              [rolledBackUid, 'Should Roll Back']
            );
            throw expectedErr;
          },
          { pool: singleClientPool }
        )
      ).rejects.toBe(expectedErr);

      // Reusing the exact single pooled client proves release happened cleanly
      // and previous user identity did not leak.
      const checkAfter = await singleClientPool.query<{
        row_count: string;
        current_uid: string | null;
      }>(
        `SELECT
           (SELECT COUNT(*)::text FROM profiles WHERE id = $1) AS row_count,
           current_setting('app.current_user_id', true) AS current_uid`,
        [rolledBackUid]
      );
      expect(checkAfter.rows[0]?.row_count).toBe('0');
      expect(checkAfter.rows[0]?.current_uid || null).toBeNull();

      // Next transaction on the reused connection gets strictly User B's identity.
      const nextUid = 'firebase-user-beta-002';
      const seenNext = await withVerifiedUserTransaction(
        nextUid,
        async (client) => {
          const res = await client.query<{ current_uid: string | null }>(
            "SELECT current_setting('app.current_user_id', true) AS current_uid"
          );
          return res.rows[0]?.current_uid ?? null;
        },
        { pool: singleClientPool }
      );
      expect(seenNext).toBe(nextUid);
    } finally {
      await singleClientPool.end();
    }
  });

  it('isolates concurrent transactions on separate pooled clients', async () => {
    const pool = await getPostgresPool();
    let releaseBarrier!: () => void;
    let arrived = 0;
    const bothEntered = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const runTx = (uid: string) =>
      withVerifiedUserTransaction(
        uid,
        async (client) => {
          const before = await client.query<{ current_uid: string | null }>(
            "SELECT current_setting('app.current_user_id', true) AS current_uid"
          );
          arrived += 1;
          if (arrived === 2) releaseBarrier();
          await bothEntered;

          const after = await client.query<{ current_uid: string | null }>(
            "SELECT current_setting('app.current_user_id', true) AS current_uid"
          );
          return {
            before: before.rows[0]?.current_uid ?? null,
            after: after.rows[0]?.current_uid ?? null,
          };
        },
        { pool }
      );

    const [resA, resB] = await Promise.all([
      runTx('concurrent-uid-alice'),
      runTx('concurrent-uid-bob'),
    ]);

    expect(resA).toEqual({ before: 'concurrent-uid-alice', after: 'concurrent-uid-alice' });
    expect(resB).toEqual({ before: 'concurrent-uid-bob', after: 'concurrent-uid-bob' });
  });

  it('rejects invalid UID without starting a transaction or modifying pool state', async () => {
    const singleClientPool = new Pool({
      connectionString: TEST_DATABASE_URL,
      max: 1,
    });
    try {
      await expect(
        withVerifiedUserTransaction('   ', async () => 'nope', { pool: singleClientPool })
      ).rejects.toBeInstanceOf(InvalidTransactionUserError);
      expect(singleClientPool.totalCount).toBe(0);
    } finally {
      await singleClientPool.end();
    }
  });

  it('preserves default pg type parsers (NUMERIC string precision, JSONB, UUID, TEXT, TIMESTAMPTZ)', async () => {
    const res = await withVerifiedUserTransaction('type-check-uid', async (client) => {
      return client.query<{
        score: string;
        meta: Record<string, unknown>;
        tags: string[];
        id: string;
        label: string;
        ts: Date;
      }>(
        `SELECT
           99.50::numeric(5,2) AS score,
           '{"ok":true}'::jsonb AS meta,
           '["a","b"]'::jsonb AS tags,
           '00000000-0000-4000-8000-000000000001'::uuid AS id,
           'hello'::text AS label,
           now() AS ts`
      );
    });

    const row = res.rows[0];
    expect(typeof row?.score).toBe('string');
    expect(row?.score).toBe('99.50');
    expect(row?.meta).toEqual({ ok: true });
    expect(row?.tags).toEqual(['a', 'b']);
    expect(typeof row?.id).toBe('string');
    expect(typeof row?.label).toBe('string');
    expect(row?.ts).toBeInstanceOf(Date);
  });

  it.skipIf(!TEST_RUNTIME_DATABASE_URL)(
    'enforces PostgreSQL RLS isolation using a non-owner, non-superuser, non-BYPASSRLS role',
    async () => {
      const runtimePool = new Pool({
        connectionString: TEST_RUNTIME_DATABASE_URL,
        max: 2,
      });
      const adminPool = await getPostgresPool();
      const userA = 'rls-user-alice';
      const userB = 'rls-user-bob';

      try {
        // Seed two distinct users via privileged setup connection.
        await adminPool.query(
          'INSERT INTO profiles (id, display_name) VALUES ($1, $2), ($3, $4) ON CONFLICT (id) DO NOTHING',
          [userA, 'Alice', userB, 'Bob']
        );

        // Verify via PostgreSQL catalogs on the SAME runtime connection that the
        // runtime role is neither superuser, BYPASSRLS, owner of public.profiles,
        // nor a member of the table-owner role.
        const privilegeCheck = await runtimePool.query<{
          current_role: string;
          table_owner: string;
          rolsuper: boolean;
          rolbypassrls: boolean;
          is_table_owner: boolean;
          is_member_of_owner: boolean;
        }>(
          `SELECT
             r.rolname AS current_role,
             pg_get_userbyid(c.relowner) AS table_owner,
             r.rolsuper,
             r.rolbypassrls,
             (c.relowner = r.oid) AS is_table_owner,
             pg_has_role(r.oid, c.relowner, 'MEMBER') AS is_member_of_owner
           FROM pg_roles r
           JOIN pg_class c ON c.relname = 'profiles'
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
           WHERE r.rolname = current_user`
        );

        expect(privilegeCheck.rows).toHaveLength(1);
        const priv = privilegeCheck.rows[0];
        expect(priv?.rolsuper).toBe(false);
        expect(priv?.rolbypassrls).toBe(false);
        expect(priv?.is_table_owner).toBe(false);
        expect(priv?.table_owner).not.toBe(priv?.current_role);
        expect(priv?.is_member_of_owner).toBe(false);

        const aliceRows = await withVerifiedUserTransaction(
          userA,
          async (client) => {
            const r = await client.query<{ id: string }>('SELECT id FROM profiles ORDER BY id');
            return r.rows.map((row) => row.id);
          },
          { pool: runtimePool }
        );
        const bobRows = await withVerifiedUserTransaction(
          userB,
          async (client) => {
            const r = await client.query<{ id: string }>('SELECT id FROM profiles ORDER BY id');
            return r.rows.map((row) => row.id);
          },
          { pool: runtimePool }
        );
        const anonRows = await runtimePool.query<{ id: string }>('SELECT id FROM profiles');

        expect(aliceRows).toEqual([userA]);
        expect(bobRows).toEqual([userB]);
        expect(anonRows.rows).toHaveLength(0);
      } finally {
        await runtimePool.end();
        await adminPool.query('DELETE FROM profiles WHERE id IN ($1, $2)', [userA, userB]);
      }
    }
  );
});
