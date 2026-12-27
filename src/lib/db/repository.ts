import 'server-only';

import type { Pool, PoolClient } from 'pg';
import { isPostgresConfigured } from '@/lib/env/server';
import { PostgresSiteRepository } from '@/lib/db/site-repository';
import type { SiteRecord } from '@/types/domain';

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super(
      'PostgreSQL / Firebase SQL Connect is not configured yet. No data was read from or written to a mock store.'
    );
    this.name = 'DatabaseNotConfiguredError';
  }
}

export interface SiteTransactionOptions {
  /** Optional caller-owned transaction client already scoped to `app.current_user_id`. */
  client?: PoolClient;
  /** Optional pool override (primarily for isolated tests). */
  pool?: Pool;
}

export interface ListSitesOptions extends SiteTransactionOptions {
  /** Include soft-archived sites. Defaults to `false` (active sites only). */
  includeArchived?: boolean;
}

export interface CreateSiteInput {
  userId: string;
  name: string;
  canonicalUrl: string;
}

export interface UpdateSiteInput {
  siteId: string;
  userId: string;
  name?: string;
  canonicalUrl?: string;
}

export interface SiteRepository {
  listByUser(userId: string, options?: ListSitesOptions): Promise<SiteRecord[]>;
  findByIdForUser(
    siteId: string,
    userId: string,
    options?: ListSitesOptions
  ): Promise<SiteRecord | null>;
  createForUser(
    input: CreateSiteInput,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord>;
  updateForUser(
    input: UpdateSiteInput,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord | null>;
  archiveForUser(
    siteId: string,
    userId: string,
    options?: SiteTransactionOptions
  ): Promise<SiteRecord | null>;
}

/**
 * Returns the PostgreSQL-backed `SiteRepository` when PostgreSQL is configured.
 * Throws `DatabaseNotConfiguredError` when unconfigured (no mock persistence).
 */
export function getSiteRepository(): SiteRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }
  return new PostgresSiteRepository();
}
