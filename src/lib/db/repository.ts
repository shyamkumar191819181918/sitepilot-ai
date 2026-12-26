import 'server-only';

import { isPostgresConfigured } from '@/lib/env/server';
import type { SiteRecord } from '@/types/domain';

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super(
      'PostgreSQL / Firebase SQL Connect is not configured yet. No data was read from or written to a mock store.'
    );
    this.name = 'DatabaseNotConfiguredError';
  }
}

export interface SiteRepository {
  listByUser(userId: string): Promise<SiteRecord[]>;
  findByIdForUser(siteId: string, userId: string): Promise<SiteRecord | null>;
  createForUser(input: {
    userId: string;
    name: string;
    canonicalUrl: string;
  }): Promise<SiteRecord>;
  updateForUser(input: {
    siteId: string;
    userId: string;
    name?: string;
    canonicalUrl?: string;
  }): Promise<SiteRecord | null>;
  deleteForUser(siteId: string, userId: string): Promise<boolean>;
}

/**
 * Stage 1 PostgreSQL repository guard.
 *
 * Intentionally preserves the relational PostgreSQL architecture (via Firebase
 * SQL Connect). Firestore is NOT used as a primary store, and no in-memory or
 * localStorage fallback is used to fake persistence.
 */
export function getSiteRepository(): SiteRepository {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  // Once the user accepts Starter Tier Terms and provisions Firebase SQL Connect
  // / PostgreSQL, bind the generated SQL Connect SDK or pg pool implementation here.
  throw new DatabaseNotConfiguredError();
}
