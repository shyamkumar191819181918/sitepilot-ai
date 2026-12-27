import 'server-only';

import type { Pool, PoolClient } from 'pg';
import { isPostgresConfigured } from '@/lib/env/server';
import { DatabaseOperationError, extractSafeDatabaseLogCode, mapPostgresError } from '@/lib/db/errors';
import { DatabasePoolError } from '@/lib/db/postgres';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import {
  DatabaseTransactionError,
  InvalidTransactionUserError,
  withVerifiedUserTransaction,
} from '@/lib/db/transaction';
import { getFirebaseAdminAuth } from '@/lib/firebase/admin';
import type { ProfileRecord } from '@/types/domain';

export const MAX_PROFILE_DISPLAY_NAME_LENGTH = 80;
const MAX_FIREBASE_UID_LENGTH = 128;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export class ProfileArchivedError extends Error {
  public readonly code = 'PROFILE_ARCHIVED';
  public readonly safeMessage: string;

  constructor(message = 'This account has been archived and cannot be used.') {
    super(message);
    this.name = 'ProfileArchivedError';
    this.safeMessage = message;
  }
}

export class ProfileNotFoundError extends Error {
  public readonly code = 'PROFILE_NOT_FOUND';
  public readonly safeMessage: string;

  constructor(message = 'User profile was not found.') {
    super(message);
    this.name = 'ProfileNotFoundError';
    this.safeMessage = message;
  }
}

export class ProfileValidationError extends Error {
  public readonly code = 'INVALID_PROFILE_INPUT';

  constructor(public readonly safeMessage: string) {
    super(safeMessage);
    this.name = 'ProfileValidationError';
  }
}

export class AccountRevocationError extends Error {
  public readonly code = 'ACCOUNT_REVOCATION_FAILED';
  public readonly safeMessage: string;

  constructor(
    message = 'Account was archived, but session revocation failed. Please retry revocation or contact support.'
  ) {
    super(message);
    this.name = 'AccountRevocationError';
    this.safeMessage = message;
  }
}

interface ProfileRow {
  id: string;
  display_name: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  archived_at: Date | string | null;
}

export interface ProfileTransactionOptions {
  /** Optional caller-owned transaction client. Never starts/commits nested transactions. */
  client?: PoolClient;
  /** Optional pool override (primarily for isolated tests). */
  pool?: Pool;
}

export interface EnsureProfileInput {
  userId: string;
  displayName?: string | null;
}

export interface UpdateDisplayNameInput {
  userId: string;
  displayName: string | null;
}

export interface ProfileRepository {
  ensureProfile(
    input: EnsureProfileInput,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord>;
  findByIdForUser(
    userId: string,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord | null>;
  updateDisplayNameForUser(
    input: UpdateDisplayNameInput,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord>;
  archiveForUser(
    userId: string,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord>;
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

/**
 * Validates and normalizes a profile display name:
 * - Rejects NUL and ASCII control characters.
 * - Trims surrounding whitespace.
 * - Converts empty/whitespace-only values to `null`.
 * - Enforces a maximum length of 80 characters.
 */
export function validateAndNormalizeDisplayName(
  raw: string | null | undefined
): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new ProfileValidationError('Display name must be a string or null.');
  }
  if (CONTROL_CHAR_REGEX.test(raw)) {
    throw new ProfileValidationError('Display name must not contain control characters.');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_PROFILE_DISPLAY_NAME_LENGTH) {
    throw new ProfileValidationError(
      `Display name must be ${MAX_PROFILE_DISPLAY_NAME_LENGTH} characters or fewer.`
    );
  }
  return trimmed;
}

function toIsoTimestamp(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function mapProfileRow(row: ProfileRow): ProfileRecord {
  return {
    id: row.id,
    displayName: row.display_name,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    archivedAt: row.archived_at === null ? null : toIsoTimestamp(row.archived_at),
  };
}

function isAlreadySafeDomainError(err: unknown): boolean {
  return (
    err instanceof ProfileArchivedError ||
    err instanceof ProfileNotFoundError ||
    err instanceof ProfileValidationError ||
    err instanceof InvalidTransactionUserError ||
    err instanceof DatabaseOperationError ||
    err instanceof DatabaseTransactionError ||
    err instanceof DatabasePoolError ||
    err instanceof DatabaseNotConfiguredError
  );
}

async function runInUserScope<T>(
  userId: string,
  operationLabel: string,
  callback: (client: PoolClient) => Promise<T>,
  options?: ProfileTransactionOptions
): Promise<T> {
  const validUserId = assertValidUserId(userId);
  try {
    if (options?.client) {
      return await callback(options.client);
    }
    return await withVerifiedUserTransaction(
      validUserId,
      callback,
      options?.pool ? { pool: options.pool } : undefined
    );
  } catch (err) {
    if (isAlreadySafeDomainError(err)) {
      throw err;
    }
    throw mapPostgresError(err, operationLabel);
  }
}

const SELECT_PROFILE_SQL = `
  SELECT id, display_name, created_at, updated_at, archived_at
  FROM profiles
  WHERE id = $1
`;

const SELECT_PROFILE_FOR_UPDATE_SQL = `
  SELECT id, display_name, created_at, updated_at, archived_at
  FROM profiles
  WHERE id = $1
  FOR UPDATE
`;

const INSERT_PROFILE_SQL = `
  INSERT INTO profiles (id, display_name)
  VALUES ($1, $2)
  ON CONFLICT (id) DO NOTHING
  RETURNING id, display_name, created_at, updated_at, archived_at
`;

const BACKFILL_DISPLAY_NAME_SQL = `
  UPDATE profiles
  SET display_name = $2
  WHERE id = $1
    AND display_name IS NULL
    AND archived_at IS NULL
  RETURNING id, display_name, created_at, updated_at, archived_at
`;

const UPDATE_DISPLAY_NAME_SQL = `
  UPDATE profiles
  SET display_name = $2
  WHERE id = $1
    AND archived_at IS NULL
  RETURNING id, display_name, created_at, updated_at, archived_at
`;

const SOFT_ARCHIVE_PROFILE_SQL = `
  UPDATE profiles
  SET archived_at = NOW()
  WHERE id = $1
    AND archived_at IS NULL
  RETURNING id, display_name, created_at, updated_at, archived_at
`;

/**
 * Direct PostgreSQL implementation of `ProfileRepository` (ADR-0002 / Task 4B1).
 *
 * - Never executes hard DELETE statements against `profiles`.
 * - Executes all queries with explicit `id = $1` ownership conditions in addition
 *   to transaction-local PostgreSQL RLS (`app.current_user_id`).
 * - Supports caller-supplied `PoolClient` without starting nested transactions.
 */
export class PostgresProfileRepository implements ProfileRepository {
  async ensureProfile(
    input: EnsureProfileInput,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord> {
    const validUserId = assertValidUserId(input.userId);
    const normalizedName = validateAndNormalizeDisplayName(input.displayName);

    return runInUserScope(
      validUserId,
      'profile.ensure',
      async (client) => {
        // 1. Idempotent creation. Returns the row only when newly inserted.
        const inserted = await client.query<ProfileRow>(INSERT_PROFILE_SQL, [
          validUserId,
          normalizedName,
        ]);
        if (inserted.rows[0]) {
          return mapProfileRow(inserted.rows[0]);
        }

        // 2. Backfill display_name ONLY when currently NULL and profile is active.
        //    Under READ COMMITTED, PostgreSQL re-checks the WHERE predicate after
        //    waiting on any concurrent row lock, preventing overwrites and churn.
        if (normalizedName !== null) {
          const backfilled = await client.query<ProfileRow>(BACKFILL_DISPLAY_NAME_SQL, [
            validUserId,
            normalizedName,
          ]);
          if (backfilled.rows[0]) {
            return mapProfileRow(backfilled.rows[0]);
          }
        }

        // 3. Read current profile state without issuing an unnecessary UPDATE.
        const existing = await client.query<ProfileRow>(SELECT_PROFILE_SQL, [validUserId]);
        const row = existing.rows[0];
        if (!row) {
          throw new DatabaseOperationError(
            'DB_UNAVAILABLE',
            'Profile could not be loaded after initialization.',
            undefined,
            true
          );
        }
        if (row.archived_at !== null) {
          throw new ProfileArchivedError();
        }
        return mapProfileRow(row);
      },
      options
    );
  }

  async findByIdForUser(
    userId: string,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord | null> {
    const validUserId = assertValidUserId(userId);
    return runInUserScope(
      validUserId,
      'profile.findById',
      async (client) => {
        const result = await client.query<ProfileRow>(SELECT_PROFILE_SQL, [validUserId]);
        return result.rows[0] ? mapProfileRow(result.rows[0]) : null;
      },
      options
    );
  }

  async updateDisplayNameForUser(
    input: UpdateDisplayNameInput,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord> {
    const validUserId = assertValidUserId(input.userId);
    const normalizedName = validateAndNormalizeDisplayName(input.displayName);

    return runInUserScope(
      validUserId,
      'profile.updateDisplayName',
      async (client) => {
        const currentRes = await client.query<ProfileRow>(SELECT_PROFILE_FOR_UPDATE_SQL, [
          validUserId,
        ]);
        const current = currentRes.rows[0];
        if (!current) {
          throw new ProfileNotFoundError();
        }
        if (current.archived_at !== null) {
          throw new ProfileArchivedError();
        }
        if (current.display_name === normalizedName) {
          // Avoid unnecessary UPDATE and updated_at trigger churn.
          return mapProfileRow(current);
        }

        const updatedRes = await client.query<ProfileRow>(UPDATE_DISPLAY_NAME_SQL, [
          validUserId,
          normalizedName,
        ]);
        const updated = updatedRes.rows[0];
        if (!updated) {
          throw new ProfileArchivedError();
        }
        return mapProfileRow(updated);
      },
      options
    );
  }

  async archiveForUser(
    userId: string,
    options?: ProfileTransactionOptions
  ): Promise<ProfileRecord> {
    const validUserId = assertValidUserId(userId);
    return runInUserScope(
      validUserId,
      'profile.archive',
      async (client) => {
        const archivedRes = await client.query<ProfileRow>(SOFT_ARCHIVE_PROFILE_SQL, [
          validUserId,
        ]);
        if (archivedRes.rows[0]) {
          return mapProfileRow(archivedRes.rows[0]);
        }

        // Preserve original archived_at and updated_at when already archived.
        const existingRes = await client.query<ProfileRow>(SELECT_PROFILE_SQL, [validUserId]);
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new ProfileNotFoundError();
        }
        return mapProfileRow(existing);
      },
      options
    );
  }
}

export function getProfileRepository(): ProfileRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }
  return new PostgresProfileRepository();
}

export interface ArchiveAccountDependencies {
  profileRepository?: Pick<ProfileRepository, 'archiveForUser'>;
  revokeRefreshTokens?: (uid: string) => Promise<void>;
}

/**
 * Orchestrates explicit account archival across PostgreSQL and Firebase Auth:
 * 1. Soft-archives the PostgreSQL profile in its own committed transaction.
 * 2. Revokes Firebase refresh tokens across devices.
 * 3. If revocation fails, retains the archived database state and throws a
 *    safe `AccountRevocationError` without logging UIDs or raw error details.
 *
 * Distinct from normal logout (DELETE /api/auth/session), which clears only
 * the current browser session cookie.
 */
export async function archiveAccountForUser(
  userId: string,
  deps: ArchiveAccountDependencies = {}
): Promise<{ profile: ProfileRecord; tokensRevoked: true }> {
  const validUserId = assertValidUserId(userId);
  const repository = deps.profileRepository ?? getProfileRepository();

  // Step 1: Commit soft archival first so archival survives revocation failure.
  const profile = await repository.archiveForUser(validUserId);

  // Step 2: Revoke Firebase refresh tokens across all devices.
  const revoke =
    deps.revokeRefreshTokens ??
    (async (uid: string) => {
      const adminAuth = getFirebaseAdminAuth();
      await adminAuth.revokeRefreshTokens(uid);
    });

  try {
    await revoke(validUserId);
  } catch (err) {
    console.error('[auth] Refresh token revocation failed after profile archival:', {
      code: extractSafeDatabaseLogCode(err),
    });
    throw new AccountRevocationError();
  }

  return { profile, tokensRevoked: true };
}
