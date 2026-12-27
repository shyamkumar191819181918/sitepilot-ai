import 'server-only';

import type { Pool, PoolClient } from 'pg';
import { getPostgresPool } from '@/lib/db/postgres';

const MAX_FIREBASE_UID_LENGTH = 128;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export class InvalidTransactionUserError extends Error {
  public readonly code = 'INVALID_TRANSACTION_USER';

  constructor(message = 'A valid verified Firebase UID is required to start a user-scoped transaction.') {
    super(message);
    this.name = 'InvalidTransactionUserError';
  }
}

export type DatabaseTransactionErrorCode =
  | 'TX_CONNECT_FAILED'
  | 'TX_BEGIN_FAILED'
  | 'TX_RLS_CONTEXT_FAILED'
  | 'TX_COMMIT_FAILED';

/**
 * Safe error thrown when transaction infrastructure operations (`pool.connect()`,
 * `BEGIN`, transaction-local `set_config`, or `COMMIT`) fail. Never exposes raw
 * SQL, connection strings, passwords, user IDs, bound parameters, or driver error text.
 */
export class DatabaseTransactionError extends Error {
  constructor(
    public readonly code: DatabaseTransactionErrorCode,
    public readonly safeMessage: string,
    public readonly sqlState?: string
  ) {
    super(safeMessage);
    this.name = 'DatabaseTransactionError';
  }
}

function extractSafeSqlState(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && /^[A-Z0-9]{5}$/.test(rawCode)) {
      return rawCode;
    }
  }
  return undefined;
}

function extractSafeLogCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/.test(rawCode)) {
      return rawCode;
    }
  }
  return 'UNKNOWN';
}

function assertValidVerifiedUserId(verifiedUserId: string): string {
  if (typeof verifiedUserId !== 'string') {
    throw new InvalidTransactionUserError();
  }
  if (
    verifiedUserId.length === 0 ||
    verifiedUserId.length > MAX_FIREBASE_UID_LENGTH ||
    verifiedUserId.trim() !== verifiedUserId ||
    CONTROL_CHAR_REGEX.test(verifiedUserId)
  ) {
    throw new InvalidTransactionUserError();
  }
  return verifiedUserId;
}

export interface VerifiedUserTransactionOptions {
  /** Optional explicit pool (primarily for isolated tests). Defaults to `getPostgresPool()`. */
  pool?: Pool;
}

/**
 * Executes a callback inside a single ACID PostgreSQL transaction scoped to a
 * **previously verified Firebase Authentication UID** via transaction-local RLS:
 *
 * ```sql
 * SELECT set_config('app.current_user_id', $1, true)
 * ```
 *
 * ### Authentication Caller Contract (CRITICAL)
 * This helper does **NOT** verify Firebase tokens or cookies. Callers MUST
 * obtain `verifiedUserId` from `verifyRequestUser(request)` in
 * `src/lib/firebase/admin.ts` (never from a request body, header, or query
 * parameter).
 *
 * ### Transaction Safety Rules
 * - Always execute ALL queries inside `callback` on the provided `client`.
 * - NEVER call `pool.query()` inside `callback` (bypasses the transaction & RLS).
 * - Never share a single `PoolClient` across concurrent requests.
 * - The third argument `true` keeps `app.current_user_id` strictly local to the
 *   current transaction so it clears automatically on `COMMIT` or `ROLLBACK`.
 * - If `BEGIN` fails, the checked-out client is destroyed rather than returned
 *   to the pool in case the underlying socket is unhealthy.
 * - Preserves the original error thrown by `callback` (or `COMMIT`) even if
 *   `ROLLBACK` fails (and destroys the client on rollback failure so a dirty
 *   connection is never returned to the pool).
 * - **Unknown `COMMIT` outcome:** If the connection drops during `COMMIT`
 *   (`TX_COMMIT_FAILED`), PostgreSQL may or may not have committed the
 *   transaction. Do **NOT** blindly retry non-idempotent writes; reconcile
 *   persisted state first.
 */
export async function withVerifiedUserTransaction<T>(
  verifiedUserId: string,
  callback: (client: PoolClient) => Promise<T>,
  options: VerifiedUserTransactionOptions = {}
): Promise<T> {
  const uid = assertValidVerifiedUserId(verifiedUserId);
  const pool = options.pool ?? (await getPostgresPool());

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    const sqlState = extractSafeSqlState(err);
    console.error('[postgres] Failed to acquire database connection:', {
      code: extractSafeLogCode(err),
    });
    throw new DatabaseTransactionError(
      'TX_CONNECT_FAILED',
      'Failed to acquire database connection.',
      sqlState
    );
  }

  let transactionStarted = false;
  let destroyClient = false;
  let released = false;

  try {
    try {
      await client.query('BEGIN');
      transactionStarted = true;
    } catch (err) {
      // Discard potentially unhealthy socket instead of returning it to the pool.
      destroyClient = true;
      const sqlState = extractSafeSqlState(err);
      console.error('[postgres] Failed to begin transaction:', {
        code: extractSafeLogCode(err),
      });
      throw new DatabaseTransactionError(
        'TX_BEGIN_FAILED',
        'Failed to start database transaction.',
        sqlState
      );
    }

    try {
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [uid]);
    } catch (err) {
      const sqlState = extractSafeSqlState(err);
      console.error('[postgres] Failed to set transaction-local RLS identity:', {
        code: extractSafeLogCode(err),
      });
      throw new DatabaseTransactionError(
        'TX_RLS_CONTEXT_FAILED',
        'Failed to configure transaction security context.',
        sqlState
      );
    }

    const result = await callback(client);

    try {
      // NOTE: If a connection drops during COMMIT, the server-side commit outcome
      // may be unknown. Callers must reconcile state — never blindly retry writes.
      await client.query('COMMIT');
      transactionStarted = false;
    } catch (err) {
      const sqlState = extractSafeSqlState(err);
      console.error('[postgres] Failed to commit transaction:', {
        code: extractSafeLogCode(err),
      });
      throw new DatabaseTransactionError(
        'TX_COMMIT_FAILED',
        'Failed to commit database transaction.',
        sqlState
      );
    }

    return result;
  } catch (originalError) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        destroyClient = true;
        console.error('[postgres] Transaction rollback failed:', {
          code: extractSafeLogCode(rollbackError),
        });
      }
    }
    throw originalError;
  } finally {
    if (!released) {
      released = true;
      client.release(destroyClient ? true : undefined);
    }
  }
}
