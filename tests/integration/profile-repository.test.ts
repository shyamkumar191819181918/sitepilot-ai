/**
 * Disposable PostgreSQL 18 integration tests for Stage 4.5 Task 4B1:
 * ProfileRepository & RLS lifecycle using a non-owner, non-superuser,
 * non-BYPASSRLS runtime role with NO DELETE privilege on `public.profiles`.
 *
 * Requires:
 *   TEST_DATABASE_URL         — privileged setup/teardown connection
 *   TEST_RUNTIME_DATABASE_URL — restricted runtime role (SELECT, INSERT, UPDATE on profiles; NO DELETE)
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapPostgresError } from '@/lib/db/errors';
import {
  PostgresProfileRepository,
  ProfileArchivedError,
} from '@/lib/db/profile-repository';
import { withVerifiedUserTransaction } from '@/lib/db/transaction';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const TEST_RUNTIME_DATABASE_URL = process.env.TEST_RUNTIME_DATABASE_URL;

const describeIntegration = describe.skipIf(!TEST_DATABASE_URL || !TEST_RUNTIME_DATABASE_URL);

describeIntegration('PostgreSQL 18 integration — ProfileRepository (Task 4B1)', () => {
  let adminPool: Pool;
  let runtimePool: Pool;
  const repo = new PostgresProfileRepository();
  const createdUids: string[] = [];

  function trackUid(uid: string): string {
    if (!createdUids.includes(uid)) createdUids.push(uid);
    return uid;
  }

  beforeAll(() => {
    adminPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 3 });
    runtimePool = new Pool({ connectionString: TEST_RUNTIME_DATABASE_URL, max: 6 });
  });

  afterAll(async () => {
    if (createdUids.length > 0) {
      await adminPool.query('DELETE FROM sites WHERE user_id = ANY($1::text[])', [createdUids]);
      await adminPool.query('DELETE FROM profiles WHERE id = ANY($1::text[])', [createdUids]);
    }
    await runtimePool.end();
    await adminPool.end();
  });

  it('runs as a non-owner, non-superuser, non-BYPASSRLS role without DELETE privilege on profiles', async () => {
    const check = await runtimePool.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      is_table_owner: boolean;
      is_member_of_owner: boolean;
      can_delete_profiles: boolean;
    }>(
      `SELECT
         r.rolsuper,
         r.rolbypassrls,
         (c.relowner = r.oid) AS is_table_owner,
         pg_has_role(r.oid, c.relowner, 'MEMBER') AS is_member_of_owner,
         has_table_privilege(current_user, 'public.profiles', 'DELETE') AS can_delete_profiles
       FROM pg_roles r
       JOIN pg_class c ON c.relname = 'profiles'
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE r.rolname = current_user`
    );

    const row = check.rows[0];
    expect(row?.rolsuper).toBe(false);
    expect(row?.rolbypassrls).toBe(false);
    expect(row?.is_table_owner).toBe(false);
    expect(row?.is_member_of_owner).toBe(false);
    expect(row?.can_delete_profiles).toBe(false);

    // Direct DELETE must fail with SQLSTATE 42501 (PERMISSION_DENIED).
    let caught: unknown;
    try {
      await runtimePool.query('DELETE FROM profiles WHERE id = $1', ['non-existent-uid']);
    } catch (err) {
      caught = err;
    }
    expect(mapPostgresError(caught, 'profile.testDelete').code).toBe('PERMISSION_DENIED');
  });

  it('handles concurrent profile creation safely under READ COMMITTED', async () => {
    const uid = trackUid('pg-concurrent-profile-001');
    const results = await Promise.all([
      repo.ensureProfile({ userId: uid, displayName: 'First Name' }, { pool: runtimePool }),
      repo.ensureProfile({ userId: uid, displayName: 'Second Name' }, { pool: runtimePool }),
      repo.ensureProfile({ userId: uid, displayName: 'Third Name' }, { pool: runtimePool }),
      repo.ensureProfile({ userId: uid, displayName: null }, { pool: runtimePool }),
    ]);

    const finalNames = new Set(results.map((r) => r.displayName));
    expect(finalNames.size).toBe(1);
    const winningName = results[0]?.displayName;
    expect(['First Name', 'Second Name', 'Third Name']).toContain(winningName);
    expect(results.every((r) => r.id === uid && r.archivedAt === null)).toBe(true);
  });

  it('backfills NULL display_name once, preserves customized names, and avoids updated_at churn', async () => {
    const uid = trackUid('pg-backfill-profile-002');
    const created = await repo.ensureProfile({ userId: uid, displayName: null }, { pool: runtimePool });
    expect(created.displayName).toBeNull();

    // Backfill NULL -> Verified Name
    const backfilled = await repo.ensureProfile(
      { userId: uid, displayName: 'Verified Name' },
      { pool: runtimePool }
    );
    expect(backfilled.displayName).toBe('Verified Name');

    // Calling ensureProfile again with a different name must NOT overwrite or churn updated_at
    const second = await repo.ensureProfile(
      { userId: uid, displayName: 'Attempted Overwrite' },
      { pool: runtimePool }
    );
    expect(second.displayName).toBe('Verified Name');
    expect(second.updatedAt).toBe(backfilled.updatedAt);

    // Calling updateDisplayNameForUser with the same normalized name must NOT churn updated_at
    const unchanged = await repo.updateDisplayNameForUser(
      { userId: uid, displayName: '  Verified Name  ' },
      { pool: runtimePool }
    );
    expect(unchanged.displayName).toBe('Verified Name');
    expect(unchanged.updatedAt).toBe(backfilled.updatedAt);
  });

  it('enforces RLS ownership isolation between distinct users', async () => {
    const aliceUid = trackUid('pg-rls-alice-003');
    const bobUid = trackUid('pg-rls-bob-004');
    await repo.ensureProfile({ userId: aliceUid, displayName: 'Alice' }, { pool: runtimePool });
    await repo.ensureProfile({ userId: bobUid, displayName: 'Bob' }, { pool: runtimePool });

    // Alice trying to read Bob's profile under Alice's transaction context sees null.
    const seenByAlice = await withVerifiedUserTransaction(
      aliceUid,
      async (client) => repo.findByIdForUser(bobUid, { client }),
      { pool: runtimePool }
    );
    expect(seenByAlice).toBeNull();

    // Direct query with Bob's own context sees Bob.
    const seenByBob = await repo.findByIdForUser(bobUid, { pool: runtimePool });
    expect(seenByBob?.id).toBe(bobUid);
  });

  it('protects archived profiles from ensureProfile backfill and display-name updates idempotently', async () => {
    const uid = trackUid('pg-archived-profile-005');
    await repo.ensureProfile({ userId: uid, displayName: null }, { pool: runtimePool });

    const archived = await repo.archiveForUser(uid, { pool: runtimePool });
    expect(archived.archivedAt).not.toBeNull();

    // Repeat archiveForUser must preserve original archivedAt and updatedAt.
    const archivedAgain = await repo.archiveForUser(uid, { pool: runtimePool });
    expect(archivedAgain.archivedAt).toBe(archived.archivedAt);
    expect(archivedAgain.updatedAt).toBe(archived.updatedAt);

    // ensureProfile must reject archived profiles without backfilling.
    await expect(
      repo.ensureProfile({ userId: uid, displayName: 'Should Not Backfill' }, { pool: runtimePool })
    ).rejects.toBeInstanceOf(ProfileArchivedError);

    // updateDisplayNameForUser must reject archived profiles.
    await expect(
      repo.updateDisplayNameForUser(
        { userId: uid, displayName: 'Should Not Update' },
        { pool: runtimePool }
      )
    ).rejects.toBeInstanceOf(ProfileArchivedError);

    const checkRow = await repo.findByIdForUser(uid, { pool: runtimePool });
    expect(checkRow?.displayName).toBeNull();
    expect(checkRow?.archivedAt).toBe(archived.archivedAt);
    expect(checkRow?.updatedAt).toBe(archived.updatedAt);
  });

  it('rolls back shared PoolClient writes on transaction error', async () => {
    const uid = trackUid('pg-rollback-profile-006');
    const boom = new Error('SIMULATED_TX_FAILURE');

    await expect(
      withVerifiedUserTransaction(
        uid,
        async (client) => {
          await repo.ensureProfile({ userId: uid, displayName: 'Rolled Back' }, { client });
          throw boom;
        },
        { pool: runtimePool }
      )
    ).rejects.toBe(boom);

    const after = await repo.findByIdForUser(uid, { pool: runtimePool });
    expect(after).toBeNull();
  });

  it('enforces ON DELETE RESTRICT on sites -> profiles foreign key (SQLSTATE 23001)', async () => {
    const uid = trackUid('pg-fk-restrict-007');
    await repo.ensureProfile({ userId: uid, displayName: 'Site Owner' }, { pool: runtimePool });
    await adminPool.query(
      'INSERT INTO sites (user_id, name, canonical_url) VALUES ($1, $2, $3)',
      [uid, 'Example Site', 'https://example.com']
    );

    let caught: unknown;
    try {
      await adminPool.query('DELETE FROM profiles WHERE id = $1', [uid]);
    } catch (err) {
      caught = err;
    }

    const mapped = mapPostgresError(caught, 'profile.fkRestrict');
    expect(mapped.code).toBe('FOREIGN_KEY_CONFLICT');
    expect(mapped.sqlState).toBe('23001');
  });
});
