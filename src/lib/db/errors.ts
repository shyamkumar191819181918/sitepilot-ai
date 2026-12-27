import 'server-only';

export type DatabaseErrorCode =
  | 'UNIQUE_CONFLICT'
  | 'FOREIGN_KEY_CONFLICT'
  | 'CHECK_VIOLATION'
  | 'NOT_NULL_VIOLATION'
  | 'PERMISSION_DENIED'
  | 'INVALID_INPUT_SYNTAX'
  | 'SERIALIZATION_FAILURE'
  | 'DEADLOCK_DETECTED'
  | 'DB_UNAVAILABLE';

/**
 * Safe typed error for PostgreSQL operations.
 * Never embeds SQL text, bound parameters, UIDs, emails, tokens, connection
 * strings, passwords, raw driver messages, or personal information.
 */
export class DatabaseOperationError extends Error {
  constructor(
    public readonly code: DatabaseErrorCode,
    public readonly safeMessage: string,
    public readonly sqlState?: string,
    public readonly retryable: boolean = false
  ) {
    super(safeMessage);
    this.name = 'DatabaseOperationError';
  }
}

const SQLSTATE_REGEX = /^[A-Z0-9]{5}$/;
const SAFE_LOG_CODE_REGEX = /^[A-Z0-9_]{1,32}$/;
const SAFE_OPERATION_LABEL_REGEX = /^[a-zA-Z0-9._:-]{1,64}$/;

/**
 * Extracts a strict 5-character PostgreSQL SQLSTATE code if present.
 */
export function extractPostgresSqlState(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && SQLSTATE_REGEX.test(rawCode)) {
      return rawCode;
    }
  }
  return undefined;
}

/**
 * Extracts a sanitized uppercase alphanumeric/underscore error code for safe logging.
 */
export function extractSafeDatabaseLogCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && SAFE_LOG_CODE_REGEX.test(rawCode)) {
      return rawCode;
    }
  }
  return 'UNKNOWN';
}

function sanitizeOperationLabel(operation: string): string {
  return SAFE_OPERATION_LABEL_REGEX.test(operation) ? operation : 'unknown';
}

/**
 * Maps an unknown PostgreSQL/driver error to a safe typed `DatabaseOperationError`
 * and logs ONLY a static operation label and sanitized error code.
 */
export function mapPostgresError(err: unknown, operation: string): DatabaseOperationError {
  if (err instanceof DatabaseOperationError) {
    return err;
  }

  const safeOperation = sanitizeOperationLabel(operation);
  const sqlState = extractPostgresSqlState(err);
  const logCode = sqlState ?? extractSafeDatabaseLogCode(err);

  console.error(`[postgres] Operation failed (${safeOperation}):`, { code: logCode });

  switch (sqlState) {
    case '23505':
      return new DatabaseOperationError(
        'UNIQUE_CONFLICT',
        'A conflicting database record already exists.',
        sqlState,
        false
      );
    case '23001':
    case '23503':
      return new DatabaseOperationError(
        'FOREIGN_KEY_CONFLICT',
        'The operation conflicts with related database records.',
        sqlState,
        false
      );
    case '23514':
      return new DatabaseOperationError(
        'CHECK_VIOLATION',
        'The supplied data violates a database constraint.',
        sqlState,
        false
      );
    case '23502':
      return new DatabaseOperationError(
        'NOT_NULL_VIOLATION',
        'A required database value was missing.',
        sqlState,
        false
      );
    case '42501':
      return new DatabaseOperationError(
        'PERMISSION_DENIED',
        'Database permissions denied this operation.',
        sqlState,
        false
      );
    case '22P02':
      return new DatabaseOperationError(
        'INVALID_INPUT_SYNTAX',
        'The supplied identifier or value format is invalid.',
        sqlState,
        false
      );
    case '40001':
      return new DatabaseOperationError(
        'SERIALIZATION_FAILURE',
        'Database transaction conflicted with a concurrent update. Please retry.',
        sqlState,
        true
      );
    case '40P01':
      return new DatabaseOperationError(
        'DEADLOCK_DETECTED',
        'Database transaction encountered a transient deadlock. Please retry.',
        sqlState,
        true
      );
    default:
      return new DatabaseOperationError(
        'DB_UNAVAILABLE',
        'The database is temporarily unavailable.',
        sqlState,
        true
      );
  }
}
