import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyRequestUser: vi.fn(),
  getSiteRepository: vi.fn(),
  listByUser: vi.fn(),
  findByIdForUser: vi.fn(),
  createForUser: vi.fn(),
  updateForUser: vi.fn(),
  archiveForUser: vi.fn(),
  getScanRepository: vi.fn(),
  listScansBySiteForUser: vi.fn(),
}));

vi.mock('@/lib/firebase/admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/admin')>(
    '@/lib/firebase/admin'
  );
  return { ...actual, verifyRequestUser: mocks.verifyRequestUser };
});

vi.mock('@/lib/db/repository', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/repository')>(
    '@/lib/db/repository'
  );
  return { ...actual, getSiteRepository: mocks.getSiteRepository };
});

vi.mock('@/lib/db/scan-repository', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/scan-repository')>(
    '@/lib/db/scan-repository'
  );
  return { ...actual, getScanRepository: mocks.getScanRepository };
});

import { DatabaseOperationError } from '@/lib/db/errors';
import { ProfileArchivedError, ProfileNotFoundError } from '@/lib/db/profile-repository';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { SiteArchivedError, SiteConflictError } from '@/lib/db/site-repository';
import { AuthServiceUnavailableError } from '@/lib/firebase/admin';
import { GET as listSitesGET, POST as createSitePOST } from '@/app/api/sites/route';
import {
  DELETE as deleteSiteDELETE,
  GET as getSiteGET,
  PATCH as patchSitePATCH,
} from '@/app/api/sites/[id]/route';
import { GET as siteScansGET } from '@/app/api/sites/[id]/scans/route';
import { MAX_FIX_API_BODY_BYTES } from '@/lib/security/request-body';
import type { SiteRecord } from '@/types/domain';

const APP_ORIGIN = 'http://localhost:3000';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_SITE: SiteRecord = {
  id: SITE_ID,
  userId: 'uid-alice',
  name: 'Example Site',
  canonicalUrl: 'https://example.com/',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  archivedAt: null,
};

function makeReq(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options?: {
    body?: unknown;
    origin?: string | null;
    authorization?: string;
  }
) {
  const headers = new Headers();
  if (options?.origin !== null) {
    headers.set('Origin', options?.origin ?? APP_ORIGIN);
  }
  if (options?.authorization) {
    headers.set('Authorization', options.authorization);
  }
  if (options?.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

function makeUnreadableBodyReq(
  method: 'POST' | 'PATCH',
  path: string,
  origin: string | null
) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (origin !== null) headers.set('Origin', origin);
  const req = new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers,
    body: JSON.stringify({ name: 'Example', url: 'https://example.com' }),
  });
  const bodySpy = vi.spyOn(req, 'body', 'get');
  return { req, bodySpy };
}

function makeChunkedOversizeReq(method: 'POST' | 'PATCH', path: string) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('x'.repeat(MAX_FIX_API_BODY_BYTES + 10)));
      controller.close();
    },
  });
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: {
      Origin: APP_ORIGIN,
      'Content-Type': 'application/json',
    },
    body: stream,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyRequestUser.mockResolvedValue({
    uid: 'uid-alice',
    email: 'alice@example.com',
    emailVerified: true,
    displayName: 'Alice',
    signInProvider: 'password',
  });
  mocks.getSiteRepository.mockReturnValue({
    listByUser: mocks.listByUser,
    findByIdForUser: mocks.findByIdForUser,
    createForUser: mocks.createForUser,
    updateForUser: mocks.updateForUser,
    archiveForUser: mocks.archiveForUser,
  });
  mocks.listByUser.mockResolvedValue([SAMPLE_SITE]);
  mocks.findByIdForUser.mockResolvedValue(SAMPLE_SITE);
  mocks.createForUser.mockResolvedValue(SAMPLE_SITE);
  mocks.updateForUser.mockResolvedValue(SAMPLE_SITE);
  mocks.archiveForUser.mockResolvedValue({
    ...SAMPLE_SITE,
    archivedAt: '2026-12-05T00:00:00.000Z',
  });
  mocks.getScanRepository.mockImplementation(() => {
    throw new DatabaseNotConfiguredError();
  });
});

describe('GET / POST /api/sites', () => {
  it('returns active sites with Cache-Control: no-store and handles profile/DB errors', async () => {
    const ok = await listSitesGET(makeReq('GET', '/api/sites'));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect((await ok.json()).sites).toEqual([SAMPLE_SITE]);

    mocks.listByUser.mockRejectedValueOnce(new ProfileArchivedError());
    const archived = await listSitesGET(makeReq('GET', '/api/sites'));
    expect(archived.status).toBe(403);
    expect(archived.headers.get('Cache-Control')).toBe('no-store');
    expect((await archived.json()).error.code).toBe('ACCOUNT_ARCHIVED');

    mocks.listByUser.mockRejectedValueOnce(new ProfileNotFoundError());
    const uninit = await listSitesGET(makeReq('GET', '/api/sites'));
    expect(uninit.status).toBe(409);
    expect((await uninit.json()).error.code).toBe('PROFILE_NOT_INITIALIZED');
  });

  it('authenticates and checks CSRF before reading request body on POST', async () => {
    mocks.verifyRequestUser.mockResolvedValueOnce(null);
    const unauth = makeUnreadableBodyReq('POST', '/api/sites', APP_ORIGIN);
    const unauthRes = await createSitePOST(unauth.req);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('Cache-Control')).toBe('no-store');
    expect(unauth.bodySpy).not.toHaveBeenCalled();

    const csrfBad = makeUnreadableBodyReq('POST', '/api/sites', 'https://evil.example');
    const csrfRes = await createSitePOST(csrfBad.req);
    expect(csrfRes.status).toBe(403);
    expect(csrfRes.headers.get('Cache-Control')).toBe('no-store');
    expect((await csrfRes.json()).error.code).toBe('CSRF_REJECTED');
    expect(csrfBad.bodySpy).not.toHaveBeenCalled();
  });

  it('allows valid Bearer requests without Origin header and rejects oversized payloads', async () => {
    const res = await createSitePOST(
      makeReq('POST', '/api/sites', {
        origin: null,
        authorization: 'Bearer valid.jwt.token',
        body: { name: 'Example', url: 'https://example.com' },
      })
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    const tooLarge = await createSitePOST(makeChunkedOversizeReq('POST', '/api/sites'));
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.headers.get('Cache-Control')).toBe('no-store');
    expect((await tooLarge.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects strict Zod extra fields and maps duplicate/archived URL conflicts safely', async () => {
    for (const extra of [{ userId: 'other' }, { archivedAt: null }, { unknown: 1 }]) {
      const res = await createSitePOST(
        makeReq('POST', '/api/sites', {
          body: { name: 'Example', url: 'https://example.com', ...extra },
        })
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    }

    mocks.createForUser.mockRejectedValueOnce(new SiteConflictError());
    const dup = await createSitePOST(
      makeReq('POST', '/api/sites', { body: { name: 'Dup', url: 'https://example.com' } })
    );
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.code).toBe('SITE_ALREADY_EXISTS');

    mocks.createForUser.mockRejectedValueOnce(new SiteArchivedError());
    const archived = await createSitePOST(
      makeReq('POST', '/api/sites', { body: { name: 'Old', url: 'https://example.com' } })
    );
    expect(archived.status).toBe(409);
    expect((await archived.json()).error.code).toBe('SITE_ARCHIVED');
  });
});

describe('GET / PATCH / DELETE /api/sites/[id]', () => {
  const ctx = { params: Promise.resolve({ id: SITE_ID }) };

  it('GET returns 400 on invalid UUID, 404 when missing/unowned/archived, and 200 with no-store', async () => {
    const bad = await getSiteGET(makeReq('GET', '/api/sites/bad'), {
      params: Promise.resolve({ id: 'bad' }),
    });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('Cache-Control')).toBe('no-store');

    mocks.findByIdForUser.mockResolvedValueOnce(null);
    const missing = await getSiteGET(makeReq('GET', `/api/sites/${SITE_ID}`), ctx);
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe('NOT_FOUND');

    const ok = await getSiteGET(makeReq('GET', `/api/sites/${SITE_ID}`), ctx);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
  });

  it('PATCH checks auth and CSRF before reading body, enforces 413/409, and rejects extra fields', async () => {
    mocks.verifyRequestUser.mockResolvedValueOnce(null);
    const unauth = makeUnreadableBodyReq('PATCH', `/api/sites/${SITE_ID}`, APP_ORIGIN);
    expect((await patchSitePATCH(unauth.req, ctx)).status).toBe(401);
    expect(unauth.bodySpy).not.toHaveBeenCalled();

    const badCsrf = makeUnreadableBodyReq('PATCH', `/api/sites/${SITE_ID}`, null);
    expect((await patchSitePATCH(badCsrf.req, ctx)).status).toBe(403);
    expect(badCsrf.bodySpy).not.toHaveBeenCalled();

    const oversize = await patchSitePATCH(
      makeChunkedOversizeReq('PATCH', `/api/sites/${SITE_ID}`),
      ctx
    );
    expect(oversize.status).toBe(413);

    const extra = await patchSitePATCH(
      makeReq('PATCH', `/api/sites/${SITE_ID}`, { body: { name: 'New', userId: 'evil' } }),
      ctx
    );
    expect(extra.status).toBe(400);

    mocks.updateForUser.mockRejectedValueOnce(new SiteArchivedError());
    const archived = await patchSitePATCH(
      makeReq('PATCH', `/api/sites/${SITE_ID}`, { body: { name: 'New Name' } }),
      ctx
    );
    expect(archived.status).toBe(409);
    expect((await archived.json()).error.code).toBe('SITE_ARCHIVED');
  });

  it('DELETE soft-archives via archiveForUser idempotently and enforces CSRF', async () => {
    const badCsrf = await deleteSiteDELETE(
      makeReq('DELETE', `/api/sites/${SITE_ID}`, { origin: null }),
      ctx
    );
    expect(badCsrf.status).toBe(403);
    expect(mocks.archiveForUser).not.toHaveBeenCalled();

    const first = await deleteSiteDELETE(makeReq('DELETE', `/api/sites/${SITE_ID}`), ctx);
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(await first.json()).toEqual({ ok: true });

    const second = await deleteSiteDELETE(makeReq('DELETE', `/api/sites/${SITE_ID}`), ctx);
    expect(second.status).toBe(200);
    expect(mocks.archiveForUser).toHaveBeenCalledTimes(2);

    mocks.archiveForUser.mockResolvedValueOnce(null);
    const missing = await deleteSiteDELETE(makeReq('DELETE', `/api/sites/${SITE_ID}`), ctx);
    expect(missing.status).toBe(404);
  });

  it('maps database and auth service errors safely without raw details', async () => {
    mocks.verifyRequestUser.mockRejectedValueOnce(new AuthServiceUnavailableError());
    const authDown = await getSiteGET(makeReq('GET', `/api/sites/${SITE_ID}`), ctx);
    expect(authDown.status).toBe(503);
    expect((await authDown.json()).error.code).toBe('AUTH_NOT_CONFIGURED');

    mocks.findByIdForUser.mockRejectedValueOnce(
      new DatabaseOperationError('DB_UNAVAILABLE', 'Database temporarily unavailable.')
    );
    const dbDown = await getSiteGET(makeReq('GET', `/api/sites/${SITE_ID}`), ctx);
    expect(dbDown.status).toBe(503);
    expect((await dbDown.json()).error.code).toBe('DB_UNAVAILABLE');
  });
});

describe('GET /api/sites/[id]/scans', () => {
  const ctx = { params: Promise.resolve({ id: SITE_ID }) };

  it('checks active profile, ownership, and preserves 503 DB_NOT_CONFIGURED for ScanRepository', async () => {
    mocks.findByIdForUser.mockRejectedValueOnce(new ProfileArchivedError());
    const archived = await siteScansGET(makeReq('GET', `/api/sites/${SITE_ID}/scans`), ctx);
    expect(archived.status).toBe(403);
    expect(archived.headers.get('Cache-Control')).toBe('no-store');
    expect((await archived.json()).error.code).toBe('ACCOUNT_ARCHIVED');

    mocks.findByIdForUser.mockResolvedValueOnce(null);
    const missing = await siteScansGET(makeReq('GET', `/api/sites/${SITE_ID}/scans`), ctx);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('Cache-Control')).toBe('no-store');

    const scanRepoPending = await siteScansGET(makeReq('GET', `/api/sites/${SITE_ID}/scans`), ctx);
    expect(scanRepoPending.status).toBe(503);
    expect(scanRepoPending.headers.get('Cache-Control')).toBe('no-store');
    expect((await scanRepoPending.json()).error.code).toBe('DB_NOT_CONFIGURED');
  });
});
