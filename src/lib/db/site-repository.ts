import 'server-only';

import type { Pool, PoolClient } from 'pg';
import {
  DatabaseOperationError,
  extractPostgresSqlState,
  mapPostgresError,
} from '@/lib/db/errors';
import { DatabasePoolError } from '@/lib/db/postgres';
import type {
  CreateSiteInput,
  ListSitesOptions,
  SiteRepository,
  SiteTransactionOptions,
  UpdateSiteInput,
} from '@/lib/db/repository';
import {
  DatabaseTransactionError,
  InvalidTransactionUserError,
  withVerifiedUserTransaction,
} from '@/lib/db/transaction';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';
import type { SiteRecord } from '@/types/domain';

export const MIN_SITE_NAME_LENGTH = 2;
export const MAX_SITE_NAME_LENGTH = 100;
const MAX_FIREBASE_UID_LENGTH = 128;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_CANONICAL_URL_UNIQUE_INDEX = 'idx_sites_user_canonical_url';

export class SiteConflictError extends Error {
  public readonly code = 'SITE_ALREADY_EXISTS';
  public readonly safeMessage: string;

  constructor(message = 'A website project with this URL already exists.') {
    super(message);
    this.name = 'SiteConflictError';
    this.safeMessage = message;
  }
}

export class SiteArchivedError extends Error {
  public readonly code = 'SITE_ARCHIVED';
  public readonly safeMessage: string;

  constructor(message = 'This website project has been archived.') {
    super(message);
    this.name = 'SiteArchivedError';
    this.safeMessage = message;
  }
}

export class SiteValidationError extends Error {
  public readonly code: string;
  public readonly safeMessage: string;

  constructor(safeMessage: string, code: string = 'VALIDATION_ERROR') {
    super(safeMessage);
    this.name = 'SiteValidationError';
    this.safeMessage = safeMessage;
    this.code = code;
  }
}

interface SiteRow {
  id: string;
  user_id: string;
  name: string;
  canonical_url: string;
  created_at: Date | string;
  updated_at: Date | string;
  archived_at: Date | string | null;
}

function assertValidUserId(userId: string): string {
  if (
    typeof userId !== 'string' ||
    userId.length === 0 ||
    userId.length > MAX_FIREBASE_UID_LENGTH ||
    userId.trim() !== userId ||
    CONTROL_CHAR_REGEX.test(userId)
  ) {
    throw new InvalidTransactionUserError();
  }
  return userId;
}

export function assertValidSiteId(siteId: string): string {
  if (typeof siteId !== 'string' || !UUID_REGEX.test(siteId)) {
    throw new SiteValidationError('Invalid website project identifier.', 'INVALID_ID');
  }
  return siteId;
}

export function validateAndNormalizeSiteName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new SiteValidationError('Project name must be a string.');
  }
  if (CONTROL_CHAR_REGEX.test(raw)) {
    throw new SiteValidationError('Project name must not contain control characters.');
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_SITE_NAME_LENGTH) {
    throw new SiteValidationError(
      `Enter a project name (at least ${MIN_SITE_NAME_LENGTH} characters).`
    );
  }
  if (trimmed.length > MAX_SITE_NAME_LENGTH) {
    throw new SiteValidationError(
      `Project name must be ${MAX_SITE_NAME_LENGTH} characters or fewer.`
    );
  }
  return trimmed;
}

export function validateAndNormalizeSiteUrl(raw: string): string {
  if (typeof raw !== 'string') {
    throw new SiteValidationError('Enter a valid public website URL.');
  }
  const check = validatePublicWebsiteUrl(raw);
  if (!check.valid || !check.normalizedUrl) {
    throw new SiteValidationError(
      check.errorMessage ?? 'Invalid public URL.',
      check.errorCode ?? 'URL_INVALID'
    );
  }
  return check.normalizedUrl;
}

function toIsoTimestamp(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function mapSiteRow(row: SiteRow): SiteRecord {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    canonicalUrl: row.canonical_url,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    archivedAt: row.archived_at === null ? null : toIsoTimestamp(row.archived_at),
  };
}

function isProfileBoundaryError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'ProfileArchivedError' || err.name === 'ProfileNotFoundError')
  );
}

function isAlreadySafeSiteError(err: unknown): boolean {
  return (
    err instanceof SiteConflictError ||
    err instanceof SiteArchivedError ||
    err instanceof SiteValidationError ||
    err instanceof InvalidTransactionUserError ||
    err instanceof DatabaseOperationError ||
    err instanceof DatabaseTransactionError ||
    err instanceof DatabasePoolError ||
    isProfileBoundaryError(err)
  );
}

function isSiteCanonicalUrlUniqueViolation(err: unknown): boolean {
  if (extractPostgresSqlState(err) !== '23505') return false;
  if (typeof err === 'object' && err !== null && 'constraint' in err) {
    return (err as { constraint?: unknown }).constraint === SITE_CANONICAL_URL_UNIQUE_INDEX;
  }
  return false;
}

/**
 * Verifies a caller-supplied `PoolClient` is already inside a transaction
 * scoped to the exact verified Firebase UID before executing any site SQL.
 * Possession of a `PoolClient` alone is never treated as proof of authorization.
 */
async function assertClientScopedToUser(client: PoolClient, userId: string): Promise<void> {
  const ctxRes = await client.query<{ current_uid: string | null }>(
    "SELECT current_setting('app.current_user_id', true) AS current_uid"
  );
  const currentUid = ctxRes.rows[0]?.current_uid ?? null;
  if (!currentUid || currentUid !== userId) {
    throw new InvalidTransactionUserError(
      'Supplied transaction client is not scoped to the verified user.'
    );
  }
}

async function runInVerifiedSiteScope<T>(
  userId: string,
  operationLabel: string,
  callback: (client: PoolClient) => Promise<T>,
  options?: SiteTransactionOptions
): Promise<T> {
  const validUserId = assertValidUserId(userId);
  try {
    if (options?.client) {
      await assertClientScopedToUser(options.client, validUserId);
      return await callback(options.client);
    }
    return await withVerifiedUserTransaction(
      validUserId,
      callback,
      options?.pool ? { pool: options.pool } : undefined
    );
  } catch (err) {
    if (isAlreadySafeSiteError(err)) {
      throw err;
    }
    throw mapPostgresError(err, operationLabel);
  }
}

const SELECT_PROFILE_STATUS_SQL = `
  SELECT id, archived_at
  FROM profiles
  WHERE id = $1
`;

const SELECT_PROFILE_STATUS_FOR_SHARE_SQL = `
  SELECT id, archived_at
  FROM profiles
  WHERE id = $1
  FOR SHARE
`;

/**
 * Enforces that the authenticated user's profile exists and is active inside
 * the SAME verified-user transaction as the site query or mutation.
 *
 * Uses `FOR SHARE` on mutating operations so profile archival cannot race with
 * a concurrent site write (preserving profile-before-site lock ordering).
 * Lazily imports profile error classes to avoid a static circular import.
 */
async function assertActiveProfileForUser(
  client: PoolClient,
  userId: string,
  mode: 'read' | 'write'
): Promise<void> {
  const sql = mode === 'write' ? SELECT_PROFILE_STATUS_FOR_SHARE_SQL : SELECT_PROFILE_STATUS_SQL;
  const res = await client.query<{ id: string; archived_at: Date | string | null }>(sql, [userId]);
  const row = res.rows[0];
  if (!row) {
    const { ProfileNotFoundError } = await import('@/lib/db/profile-repository');
    throw new ProfileNotFoundError();
  }
  if (row.archived_at !== null) {
    const { ProfileArchivedError } = await import('@/lib/db/profile-repository');
    throw new ProfileArchivedError();
  }
}

const LIST_ACTIVE_SITES_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE user_id = $1
    AND archived_at IS NULL
  ORDER BY created_at DESC, id DESC
`;

const LIST_ALL_SITES_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE user_id = $1
  ORDER BY created_at DESC, id DESC
`;

const FIND_ACTIVE_SITE_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE id = $1
    AND user_id = $2
    AND archived_at IS NULL
`;

const FIND_SITE_INCLUDING_ARCHIVED_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE id = $1
    AND user_id = $2
`;

const FIND_SITE_FOR_UPDATE_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE id = $1
    AND user_id = $2
  FOR UPDATE
`;

const FIND_SITE_BY_USER_URL_SQL = `
  SELECT id, user_id, name, canonical_url, created_at, updated_at, archived_at
  FROM sites
  WHERE user_id = $1
    AND canonical_url = $2
`;

const INSERT_SITE_SQL = `
  INSERT INTO sites (user_id, name, canonical_url)
  VALUES ($1, $2, $3)
  ON CONFLICT (user_id, canonical_url) DO NOTHING
  RETURNING id, user_id, name, canonical_url, created_at, updated_at, archived_at
`;

const UPDATE_SITE_SQL = `
  UPDATE sites
  SET name = $3,
      canonical_url = $4
  WHERE id = $1
    AND user_id = $2
    AND archived_at IS NULL
  RETURNING id, user_id, name, canonical_url, created_at, updated_at, archived_at
`;

const SOFT_ARCHIVE_SITE_SQL = `
  UPDATE sites
  SET archived_at = NOW()
  WHERE id = $1
    AND user_id = $2
    AND archived_at IS NULL
  RETURNING id, user_id, name, canonical_url, created_at, updated_at, archived_at
`;

async function resolveCanonicalUrlConflict(
  client: PoolClient,
  userId: string,
  canonicalUrl: string
): Promise<never> {
  const existingRes = await client.query<SiteRow>(FIND_SITE_BY_USER_URL_SQL, [
    userId,
    canonicalUrl,
  ]);
  const existing = existingRes.rows[0];
  if (existing) {
    if (existing.archived_at !== null) {
      throw new SiteArchivedError(
        'This website URL belongs to an archived project and cannot be re-added.'
      );
    }
    throw new SiteConflictError();
  }
  throw new DatabaseOperationError(
    'SERIALIZATION_FAILURE',
    'A concurrent update conflicted with this website project. Please retry.',
    '23505',
    true
  );
}

/**
 * Direct PostgreSQL implementation of `SiteRepository` (ADR-0002 / Task 4B2).
 *
 * - Never executes SQL `DELETE` statements against `sites` (soft archival only).
 * - Enforces active-profile checks inside the same verified-user transaction.
 * - Uses explicit `user_id` ownership predicates alongside PostgreSQL RLS.
 * - Locks `profiles` (`FOR SHARE`) before mutating `sites` (`FOR UPDATE`).
 */
export class PostgresSiteRepository implements SiteRepository {
  async listByUser(
    userId: string,
    options?: ListSitesOptions
  ): Promise<SiteRecord[]> {
    const validUserId = assertValidUserId(userId);
    const includeArchived = options?.includeArchived === true;

    return runInVerifiedSiteScope(
      validUserId,
      'site.list',
      async (client) => {
        await assertActiveProfileForUser(client, validUserId, 'read');
        const sql = includeArchived ? LIST_ALL_SITES_SQL : LIST_ACTIVE_SITES_SQL;
        const result = await client.query<SiteRow>(sql, [validUserId]);
        return result.rows.map(mapSiteRow);
      },
      options
    );
  }

  async findByIdForUser(
    siteId: string,
    userId: string,
    options?: ListSitesOptions
  ): Promise<SiteRecord | null> {
    const validSiteId = assertValidSiteId(siteId);
    const validUserId = assertValidUserId(userId);
    const includeArchived = options?.includeArchived === true;

    return runInVerifiedSiteScope(
      validUserId,
      'site.findById',
      async (client) => {
        await assertActiveProfileForUser(client, validUserId, 'read');
        const sql = includeArchived ? FIND_SITE_INCLUDING_ARCHIVED_SQL : FIND_ACTIVE_SITE_SQL;
        const result = await client.query<SiteRow>(sql, [validSiteId, validUserId]);
        return result.rows[0] ? mapSiteRow(result.rows[0]) : null;
      },
      options
    );
  }

  async createForUser(
    input: CreateSiteInput,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord> {
    const validUserId = assertValidUserId(input.userId);
    const normalizedName = validateAndNormalizeSiteName(input.name);
    const normalizedUrl = validateAndNormalizeSiteUrl(input.canonicalUrl);

    return runInVerifiedSiteScope(
      validUserId,
      'site.create',
      async (client) => {
        await assertActiveProfileForUser(client, validUserId, 'write');
        const inserted = await client.query<SiteRow>(INSERT_SITE_SQL, [
          validUserId,
          normalizedName,
          normalizedUrl,
        ]);
        if (inserted.rows[0]) {
          return mapSiteRow(inserted.rows[0]);
        }
        return resolveCanonicalUrlConflict(client, validUserId, normalizedUrl);
      },
      options
    );
  }

  async updateForUser(
    input: UpdateSiteInput,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord | null> {
    const validSiteId = assertValidSiteId(input.siteId);
    const validUserId = assertValidUserId(input.userId);

    if (input.name === undefined && input.canonicalUrl === undefined) {
      throw new SiteValidationError('Provide at least one field to update.');
    }

    const normalizedName =
      input.name !== undefined ? validateAndNormalizeSiteName(input.name) : undefined;
    const normalizedUrl =
      input.canonicalUrl !== undefined
        ? validateAndNormalizeSiteUrl(input.canonicalUrl)
        : undefined;

    return runInVerifiedSiteScope(
      validUserId,
      'site.update',
      async (client) => {
        await assertActiveProfileForUser(client, validUserId, 'write');

        const currentRes = await client.query<SiteRow>(FIND_SITE_FOR_UPDATE_SQL, [
          validSiteId,
          validUserId,
        ]);
        const current = currentRes.rows[0];
        if (!current) {
          return null;
        }
        if (current.archived_at !== null) {
          throw new SiteArchivedError('Archived website projects cannot be modified.');
        }

        const nextName = normalizedName ?? current.name;
        const nextUrl = normalizedUrl ?? current.canonical_url;
        if (nextName === current.name && nextUrl === current.canonical_url) {
          // Avoid unnecessary UPDATE and updated_at trigger churn.
          return mapSiteRow(current);
        }

        // Guard UPDATE with a SAVEPOINT so a concurrent 23505 unique violation
        // does not leave the transaction aborted before resolving active vs archived conflict.
        await client.query('SAVEPOINT sp_site_update');
        let updatedRow: SiteRow | undefined;
        let savepointReleased = false;
        try {
          const updatedRes = await client.query<SiteRow>(UPDATE_SITE_SQL, [
            validSiteId,
            validUserId,
            nextName,
            nextUrl,
          ]);
          updatedRow = updatedRes.rows[0];
          await client.query('RELEASE SAVEPOINT sp_site_update');
          savepointReleased = true;
        } catch (err) {
          if (!savepointReleased) {
            await client.query('ROLLBACK TO SAVEPOINT sp_site_update').catch(() => undefined);
            await client.query('RELEASE SAVEPOINT sp_site_update').catch(() => undefined);
          }
          if (isSiteCanonicalUrlUniqueViolation(err)) {
            return resolveCanonicalUrlConflict(client, validUserId, nextUrl);
          }
          throw err;
        }

        if (!updatedRow) {
          throw new SiteArchivedError('Archived website projects cannot be modified.');
        }
        return mapSiteRow(updatedRow);
      },
      options
    );
  }

  async archiveForUser(
    siteId: string,
    userId: string,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord | null> {
    const validSiteId = assertValidSiteId(siteId);
    const validUserId = assertValidUserId(userId);

    return runInVerifiedSiteScope(
      validUserId,
      'site.archive',
      async (client) => {
        await assertActiveProfileForUser(client, validUserId, 'write');

        const archivedRes = await client.query<SiteRow>(SOFT_ARCHIVE_SITE_SQL, [
          validSiteId,
          validUserId,
        ]);
        if (archivedRes.rows[0]) {
          return mapSiteRow(archivedRes.rows[0]);
        }

        // Idempotent: return already-archived record preserving original timestamps, or null.
        const existingRes = await client.query<SiteRow>(FIND_SITE_INCLUDING_ARCHIVED_SQL, [
          validSiteId,
          validUserId,
        ]);
        return existingRes.rows[0] ? mapSiteRow(existingRes.rows[0]) : null;
      },
      options
    );
  }
}

export type { Pool };
