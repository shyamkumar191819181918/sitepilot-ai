/**
 * Disposable PostgreSQL 18 integration tests for Stage 4.5 Task 4B2:
 * SiteRepository & soft-archival lifecycle using a non-owner, non-superuser,
 * non-BYPASSRLS runtime role with NO DELETE privilege on `profiles` or `sites`.
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapPostgresError } from '@/lib/db/errors';
import {
  PostgresProfileRepository,
  ProfileArchivedError,
  ProfileNotFoundError,
} from '@/lib/db/profile-repository';
import {
  PostgresSiteRepository,
  SiteArchivedError,
  SiteConflictError,
} from '@/lib/db/site-repository';
import { withVerifiedUserTransaction } from '@/lib/db/transaction';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const TEST_RUNTIME_DATABASE_URL = process.env.TEST_RUNTIME_DATABASE_URL;

const describeIntegration = describe.skipIf(!TEST_DATABASE_URL || !TEST_RUNTIME_DATABASE_URL);

describeIntegration('PostgreSQL 18 integration — SiteRepository (Task 4B2)', () => {
  let adminPool: Pool;
  let runtimePool: Pool;
  const profileRepo = new PostgresProfileRepository();
  const siteRepo = new PostgresSiteRepository();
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
      await adminPool.query('DELETE FROM scans WHERE user_id = ANY($1::text[])', [createdUids]);
      await adminPool.query('DELETE FROM sites WHERE user_id = ANY($1::text[])', [createdUids]);
      await adminPool.query('DELETE FROM profiles WHERE id = ANY($1::text[])', [createdUids]);
    }
    await runtimePool.end();
    await adminPool.end();
  });

  it('runs as a restricted non-owner runtime role without DELETE privilege on profiles or sites', async () => {
    const check = await runtimePool.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      owns_sites: boolean;
      member_of_owner: boolean;
      can_delete_profiles: boolean;
      can_delete_sites: boolean;
    }>(
      `SELECT
         r.rolsuper,
         r.rolbypassrls,
         (c.relowner = r.oid) AS owns_sites,
         pg_has_role(r.oid, c.relowner, 'MEMBER') AS member_of_owner,
         has_table_privilege(current_user, 'public.profiles', 'DELETE') AS can_delete_profiles,
         has_table_privilege(current_user, 'public.sites', 'DELETE') AS can_delete_sites
       FROM pg_roles r
       JOIN pg_class c ON c.relname = 'sites'
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE r.rolname = current_user`
    );

    const row = check.rows[0];
    expect(row?.rolsuper).toBe(false);
    expect(row?.rolbypassrls).toBe(false);
    expect(row?.owns_sites).toBe(false);
    expect(row?.member_of_owner).toBe(false);
    expect(row?.can_delete_profiles).toBe(false);
    expect(row?.can_delete_sites).toBe(false);
  });

  it('enforces missing/archived profile checks and RLS cross-user isolation', async () => {
    const missingUid = 'pg-site-no-profile-001';
    await expect(siteRepo.listByUser(missingUid, { pool: runtimePool })).rejects.toBeInstanceOf(
      ProfileNotFoundError
    );

    const aliceUid = trackUid('pg-site-alice-002');
    const bobUid = trackUid('pg-site-bob-003');
    await profileRepo.ensureProfile({ userId: aliceUid, displayName: 'Alice' }, { pool: runtimePool });
    await profileRepo.ensureProfile({ userId: bobUid, displayName: 'Bob' }, { pool: runtimePool });

    const aliceSite = await siteRepo.createForUser(
      { userId: aliceUid, name: 'Alice Site', canonicalUrl: 'https://alice.example' },
      { pool: runtimePool }
    );
    expect(aliceSite.archivedAt).toBeNull();

    // Bob cannot read, update, or archive Alice's site.
    expect(await siteRepo.findByIdForUser(aliceSite.id, bobUid, { pool: runtimePool })).toBeNull();
    expect(
      await siteRepo.updateForUser(
        { siteId: aliceSite.id, userId: bobUid, name: 'Hijacked' },
        { pool: runtimePool }
      )
    ).toBeNull();
    expect(await siteRepo.archiveForUser(aliceSite.id, bobUid, { pool: runtimePool })).toBeNull();

    // Archiving Bob's profile blocks Bob from all site operations.
    await profileRepo.archiveForUser(bobUid, { pool: runtimePool });
    await expect(siteRepo.listByUser(bobUid, { pool: runtimePool })).rejects.toBeInstanceOf(
      ProfileArchivedError
    );
    await expect(
      siteRepo.createForUser(
        { userId: bobUid, name: 'Bob Site', canonicalUrl: 'https://bob.example' },
        { pool: runtimePool }
      )
    ).rejects.toBeInstanceOf(ProfileArchivedError);
  });

  it('enforces active/archived URL uniqueness, no-op update stability, and idempotent soft archival', async () => {
    const uid = trackUid('pg-site-lifecycle-004');
    await profileRepo.ensureProfile({ userId: uid, displayName: 'Owner' }, { pool: runtimePool });

    const created = await siteRepo.createForUser(
      { userId: uid, name: 'Primary', canonicalUrl: 'https://lifecycle.example' },
      { pool: runtimePool }
    );

    // Active duplicate fails with SiteConflictError.
    await expect(
      siteRepo.createForUser(
        { userId: uid, name: 'Duplicate', canonicalUrl: 'https://lifecycle.example' },
        { pool: runtimePool }
      )
    ).rejects.toBeInstanceOf(SiteConflictError);

    // No-op update does not change updated_at.
    await new Promise((resolve) => setTimeout(resolve, 15));
    const noop = await siteRepo.updateForUser(
      { siteId: created.id, userId: uid, name: '  Primary  ' },
      { pool: runtimePool }
    );
    expect(noop?.updatedAt).toBe(created.updatedAt);

    // Soft-archive site and verify repeated archive preserves timestamps.
    const archived = await siteRepo.archiveForUser(created.id, uid, { pool: runtimePool });
    expect(archived?.archivedAt).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 15));
    const archivedAgain = await siteRepo.archiveForUser(created.id, uid, { pool: runtimePool });
    expect(archivedAgain?.archivedAt).toBe(archived?.archivedAt);
    expect(archivedAgain?.updatedAt).toBe(archived?.updatedAt);

    // Hidden by default, visible only with includeArchived: true.
    expect(await siteRepo.findByIdForUser(created.id, uid, { pool: runtimePool })).toBeNull();
    expect(
      (await siteRepo.findByIdForUser(created.id, uid, { pool: runtimePool, includeArchived: true }))
        ?.id
    ).toBe(created.id);
    expect(await siteRepo.listByUser(uid, { pool: runtimePool })).toHaveLength(0);
    expect(
      await siteRepo.listByUser(uid, { pool: runtimePool, includeArchived: true })
    ).toHaveLength(1);

    // Updating archived site is rejected.
    await expect(
      siteRepo.updateForUser({ siteId: created.id, userId: uid, name: 'Revive' }, { pool: runtimePool })
    ).rejects.toBeInstanceOf(SiteArchivedError);

    // Re-adding archived canonical URL returns SiteArchivedError (never resurrects).
    await expect(
      siteRepo.createForUser(
        { userId: uid, name: 'Re-add', canonicalUrl: 'https://lifecycle.example' },
        { pool: runtimePool }
      )
    ).rejects.toBeInstanceOf(SiteArchivedError);

    // Updating another active site to the archived URL also hits SAVEPOINT + SiteArchivedError.
    const second = await siteRepo.createForUser(
      { userId: uid, name: 'Secondary', canonicalUrl: 'https://second.example' },
      { pool: runtimePool }
    );
    await expect(
      siteRepo.updateForUser(
        { siteId: second.id, userId: uid, canonicalUrl: 'https://lifecycle.example' },
        { pool: runtimePool }
      )
    ).rejects.toBeInstanceOf(SiteArchivedError);
  });

  it('rolls back shared PoolClient writes on error and verifies DB CHECK constraints', async () => {
    const uid = trackUid('pg-site-tx-005');
    await profileRepo.ensureProfile({ userId: uid, displayName: 'Tx User' }, { pool: runtimePool });

    const boom = new Error('SIMULATED_ROLLBACK');
    await expect(
      withVerifiedUserTransaction(
        uid,
        async (client) => {
          await siteRepo.createForUser(
            { userId: uid, name: 'Temp Site', canonicalUrl: 'https://temp.example' },
            { client }
          );
          throw boom;
        },
        { pool: runtimePool }
      )
    ).rejects.toBe(boom);
    expect(await siteRepo.listByUser(uid, { pool: runtimePool })).toHaveLength(0);

    // Direct invalid name length triggers CHECK constraint 23514.
    let caught: unknown;
    try {
      await adminPool.query(
        'INSERT INTO sites (user_id, name, canonical_url) VALUES ($1, $2, $3)',
        [uid, 'x', 'https://check.example']
      );
    } catch (err) {
      caught = err;
    }
    expect(mapPostgresError(caught, 'site.check').code).toBe('CHECK_VIOLATION');
  });

  it('prevents permanent deletion of a site with dependent scans (ON DELETE RESTRICT 23001)', async () => {
    const uid = trackUid('pg-site-fk-006');
    await profileRepo.ensureProfile({ userId: uid, displayName: 'FK User' }, { pool: runtimePool });
    const site = await siteRepo.createForUser(
      { userId: uid, name: 'Scanned Site', canonicalUrl: 'https://scanned.example' },
      { pool: runtimePool }
    );
    await adminPool.query(
      'INSERT INTO scans (site_id, user_id, submitted_url) VALUES ($1, $2, $3)',
      [site.id, uid, 'https://scanned.example/']
    );

    let caught: unknown;
    try {
      await adminPool.query('DELETE FROM sites WHERE id = $1', [site.id]);
    } catch (err) {
      caught = err;
    }
    const mapped = mapPostgresError(caught, 'site.fkRestrict');
    expect(mapped.code).toBe('FOREIGN_KEY_CONFLICT');
    expect(mapped.sqlState).toBe('23001');
  });
});
