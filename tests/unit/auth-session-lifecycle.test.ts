import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookieGet: vi.fn(),
  isFirebaseAdminConfigured: vi.fn(),
  getServerConfig: vi.fn(),
  verifyIdToken: vi.fn(),
  verifySessionCookie: vi.fn(),
  createSessionCookie: vi.fn(),
  revokeRefreshTokens: vi.fn(),
  getProfileRepository: vi.fn(),
  ensureProfile: vi.fn(),
  findByIdForUser: vi.fn(),
  archiveForUser: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  updateProfile: vi.fn(),
  getPublicFirebaseConfig: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: mocks.cookieGet,
  })),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: vi.fn(() => [{}]),
  getApp: vi.fn(() => ({})),
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: vi.fn(() => ({
    verifyIdToken: mocks.verifyIdToken,
    verifySessionCookie: mocks.verifySessionCookie,
    createSessionCookie: mocks.createSessionCookie,
    revokeRefreshTokens: mocks.revokeRefreshTokens,
  })),
}));

vi.mock('@/lib/env/server', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env/server')>('@/lib/env/server');
  return {
    ...actual,
    isFirebaseAdminConfigured: mocks.isFirebaseAdminConfigured,
    getServerConfig: mocks.getServerConfig,
  };
});

vi.mock('@/lib/db/profile-repository', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/profile-repository')>(
    '@/lib/db/profile-repository'
  );
  return {
    ...actual,
    getProfileRepository: mocks.getProfileRepository,
  };
});

vi.mock('firebase/app', () => ({
  getApps: vi.fn(() => [{}]),
  getApp: vi.fn(() => ({})),
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: null })),
  GoogleAuthProvider: class {},
  signInWithPopup: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: mocks.createUserWithEmailAndPassword,
  updateProfile: mocks.updateProfile,
  sendPasswordResetEmail: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
}));

vi.mock('@/lib/env/client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env/client')>('@/lib/env/client');
  return {
    ...actual,
    getPublicFirebaseConfig: mocks.getPublicFirebaseConfig,
  };
});

import {
  AuthServiceUnavailableError,
  parseStrictBearerToken,
  verifyRequestUser,
} from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { DatabaseOperationError } from '@/lib/db/errors';
import { ProfileArchivedError } from '@/lib/db/profile-repository';
import { InvalidTransactionUserError } from '@/lib/db/transaction';
import { DELETE, GET, POST } from '@/app/api/auth/session/route';
import {
  createAuthSessionSyncCoordinator,
  synchronizeAuthSession,
  type AuthSessionSyncResult,
} from '@/features/auth/auth-context';
import {
  isSignupSyncPending,
  registerWithEmail,
  subscribeSignupComplete,
  type SignupSyncEvent,
} from '@/lib/firebase/client';
import type { ProfileRecord } from '@/types/domain';

const APP_ORIGIN = 'http://localhost:3000';
const VALID_TOKEN = 'valid.firebase.id.token.1234567890';
const SAMPLE_PROFILE: ProfileRecord = {
  id: 'uid-alice',
  displayName: 'Alice',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  archivedAt: null,
};

function makeDecoded(overrides?: Record<string, unknown>) {
  return {
    uid: 'uid-alice',
    email: 'alice@example.com',
    email_verified: true,
    name: 'Alice',
    auth_time: Math.floor(Date.now() / 1000) - 30,
    firebase: { sign_in_provider: 'password' },
    ...overrides,
  };
}

function makePost(
  body: unknown,
  options?: { origin?: string | null; authorization?: string; rawBody?: string }
) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (options?.origin !== null) {
    headers.set('Origin', options?.origin ?? APP_ORIGIN);
  }
  if (options?.authorization !== undefined) {
    headers.set('Authorization', options.authorization);
  }
  return new Request(`${APP_ORIGIN}/api/auth/session`, {
    method: 'POST',
    headers,
    body: options?.rawBody ?? JSON.stringify(body),
  });
}

function makeChunkedOversizePost(byteLength: number) {
  const payload = 'a'.repeat(byteLength);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  return new Request(`${APP_ORIGIN}/api/auth/session`, {
    method: 'POST',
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
  mocks.isFirebaseAdminConfigured.mockReturnValue(true);
  mocks.getServerConfig.mockReturnValue({
    nodeEnv: 'production',
    gcpProjectId: 'sitepilot-test',
    sessionCookieName: 'sitepilot_session',
    aiProvider: 'gemini',
    aiModel: 'gemini-helium',
    aiTimeoutMs: 12000,
    databaseUrlConfigured: true,
    sqlConnectServiceId: null,
    sqlConnectLocation: null,
    sqlConnectConnectorId: null,
  });
  mocks.getProfileRepository.mockReturnValue({
    ensureProfile: mocks.ensureProfile,
    findByIdForUser: mocks.findByIdForUser,
    archiveForUser: mocks.archiveForUser,
  });
  mocks.ensureProfile.mockResolvedValue(SAMPLE_PROFILE);
  mocks.findByIdForUser.mockResolvedValue(SAMPLE_PROFILE);
  mocks.verifyIdToken.mockResolvedValue(makeDecoded());
  mocks.verifySessionCookie.mockResolvedValue(makeDecoded());
  mocks.createSessionCookie.mockResolvedValue('signed-session-cookie-value');
  mocks.cookieGet.mockReturnValue(undefined);
});

describe('Firebase Authorization Bearer strict parsing', () => {
  it('accepts valid Bearer token case-insensitively', () => {
    expect(parseStrictBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(parseStrictBearerToken('bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(parseStrictBearerToken('BEARER   abc.def.ghi')).toBe('abc.def.ghi');
  });

  it.each([
    '',
    '   ',
    'Bearer',
    'Bearer ',
    'Bearer   ',
    'Basic dXNlcjpwYXNz',
    'Token abc.def',
    'Bearerabc',
    'Bearer part1 part2',
    'Bearer\ttoken',
  ])('rejects malformed Authorization header %j', (header) => {
    expect(parseStrictBearerToken(header)).toBeNull();
  });

  it('does NOT fall back to session cookie when malformed Authorization header is supplied', async () => {
    mocks.cookieGet.mockReturnValue({ value: 'valid-cookie' });

    const req = new Request(`${APP_ORIGIN}/api/auth/session`, {
      headers: { Authorization: 'Basic invalid' },
    });
    const user = await verifyRequestUser(req);

    expect(user).toBeNull();
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    expect(mocks.verifySessionCookie).not.toHaveBeenCalled();
  });

  it('does NOT fall back to session cookie when Bearer header is blank', async () => {
    mocks.cookieGet.mockReturnValue({ value: 'valid-cookie' });

    const req = new Request(`${APP_ORIGIN}/api/auth/session`, {
      headers: { Authorization: 'Bearer    ' },
    });
    const user = await verifyRequestUser(req);

    expect(user).toBeNull();
    expect(mocks.verifySessionCookie).not.toHaveBeenCalled();
  });

  it('verifies ID token and session cookie with checkRevoked=true', async () => {
    const bearerReq = new Request(`${APP_ORIGIN}/api/auth/session`, {
      headers: { Authorization: 'bearer valid.jwt.token' },
    });
    const bearerUser = await verifyRequestUser(bearerReq);
    expect(bearerUser?.uid).toBe('uid-alice');
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('valid.jwt.token', true);

    mocks.cookieGet.mockReturnValue({ value: 'valid-cookie' });
    const cookieReq = new Request(`${APP_ORIGIN}/api/auth/session`);
    const cookieUser = await verifyRequestUser(cookieReq);
    expect(cookieUser?.uid).toBe('uid-alice');
    expect(mocks.verifySessionCookie).toHaveBeenCalledWith('valid-cookie', true);
  });
});

describe('POST /api/auth/session', () => {
  it('enforces CSRF Origin and prevents Authorization header from bypassing Origin checks', async () => {
    const missingOrigin = await POST(makePost({ idToken: VALID_TOKEN }, { origin: null }));
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();

    const bypassedWithAuth = await POST(
      makePost(
        { idToken: VALID_TOKEN },
        { origin: 'https://evil.example', authorization: `Bearer ${VALID_TOKEN}` }
      )
    );
    expect(bypassedWithAuth.status).toBe(403);
    expect(bypassedWithAuth.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it('enforces 16 KB bounded JSON body, valid JSON, and strict Zod schema', async () => {
    const oversized = await POST(makeChunkedOversizePost(16_385));
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get('Cache-Control')).toBe('no-store');

    const badJson = await POST(makePost(null, { rawBody: '{not json' }));
    expect(badJson.status).toBe(400);

    const extraField = await POST(makePost({ idToken: VALID_TOKEN, extra: true }));
    expect(extraField.status).toBe(400);
  });

  it('creates session cookie only after profile bootstrap succeeds with secure attributes', async () => {
    const order: string[] = [];
    mocks.ensureProfile.mockImplementationOnce(async () => {
      order.push('ensureProfile');
      return SAMPLE_PROFILE;
    });
    mocks.createSessionCookie.mockImplementationOnce(async () => {
      order.push('createSessionCookie');
      return 'cookie-abc';
    });

    const res = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(order).toEqual(['ensureProfile', 'createSessionCookie']);
    expect(mocks.verifyIdToken).toHaveBeenCalledWith(VALID_TOKEN, true);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sitepilot_session=cookie-abc');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=432000');
    expect(setCookie).toContain('Secure');

    const body = await res.json();
    expect(body.user.uid).toBe('uid-alice');
    expect(body.profile).toEqual(SAMPLE_PROFILE);
  });

  it('rejects stale, future-skewed, or invalid auth_time with 401 RECENT_AUTH_REQUIRED', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const authTime of [now - 301, now + 61, undefined, NaN, 0, -10, now - 10.5]) {
      mocks.verifyIdToken.mockResolvedValueOnce(makeDecoded({ auth_time: authTime }));
      const res = await POST(makePost({ idToken: VALID_TOKEN }));
      expect(res.status).toBe(401);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const body = await res.json();
      expect(body.error.code).toBe('RECENT_AUTH_REQUIRED');
    }
    expect(mocks.createSessionCookie).not.toHaveBeenCalled();
  });

  it('maps archived account and database failures without issuing a session cookie', async () => {
    mocks.ensureProfile.mockRejectedValueOnce(new ProfileArchivedError());
    const archived = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(archived.status).toBe(403);
    expect((await archived.json()).error.code).toBe('ACCOUNT_ARCHIVED');
    expect(archived.headers.get('set-cookie')).toBeNull();

    mocks.getProfileRepository.mockImplementationOnce(() => {
      throw new DatabaseNotConfiguredError();
    });
    const unconfigured = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(unconfigured.status).toBe(503);
    expect((await unconfigured.json()).error.code).toBe('DB_NOT_CONFIGURED');
    expect(unconfigured.headers.get('set-cookie')).toBeNull();

    mocks.ensureProfile.mockRejectedValueOnce(
      new DatabaseOperationError('DB_UNAVAILABLE', 'Database unavailable.')
    );
    const unavailable = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(unavailable.status).toBe(503);
    expect((await unavailable.json()).error.code).toBe('DB_UNAVAILABLE');
    expect(unavailable.headers.get('set-cookie')).toBeNull();

    mocks.ensureProfile.mockRejectedValueOnce(
      new InvalidTransactionUserError('Invalid UID secret-uid-value')
    );
    const invalidUser = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(invalidUser.status).toBe(401);
    expect(invalidUser.headers.get('Cache-Control')).toBe('no-store');
    expect(invalidUser.headers.get('set-cookie')).toBeNull();
    const invalidUserBody = await invalidUser.text();
    expect(JSON.parse(invalidUserBody).error.code).toBe('INVALID_TOKEN');
    expect(invalidUserBody).not.toContain('secret-uid-value');

    expect(mocks.createSessionCookie).not.toHaveBeenCalled();
  });

  it('returns 503 AUTH_NOT_CONFIGURED when Firebase Admin is unavailable', async () => {
    mocks.isFirebaseAdminConfigured.mockReturnValue(false);
    const res = await POST(makePost({ idToken: VALID_TOKEN }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe('AUTH_NOT_CONFIGURED');
  });
});

describe('GET /api/auth/session', () => {
  it('returns user and profile read-only with Cache-Control: no-store and no recent auth_time check', async () => {
    mocks.cookieGet.mockReturnValue({ value: 'existing-cookie' });
    mocks.verifySessionCookie.mockResolvedValueOnce(
      makeDecoded({ auth_time: Math.floor(Date.now() / 1000) - 86400 })
    );

    const res = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.ensureProfile).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.profile).toEqual(SAMPLE_PROFILE);
  });

  it('returns 409 PROFILE_NOT_INITIALIZED when profile row is missing', async () => {
    mocks.cookieGet.mockReturnValue({ value: 'existing-cookie' });
    mocks.findByIdForUser.mockResolvedValueOnce(null);

    const res = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(res.status).toBe(409);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('PROFILE_NOT_INITIALIZED');
  });

  it('returns 403 ACCOUNT_ARCHIVED, 503 DB_NOT_CONFIGURED, and 503 DB_UNAVAILABLE appropriately', async () => {
    mocks.cookieGet.mockReturnValue({ value: 'existing-cookie' });

    mocks.findByIdForUser.mockResolvedValueOnce({
      ...SAMPLE_PROFILE,
      archivedAt: '2026-12-10T00:00:00.000Z',
    });
    const archived = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(archived.status).toBe(403);
    expect((await archived.json()).error.code).toBe('ACCOUNT_ARCHIVED');

    mocks.getProfileRepository.mockImplementationOnce(() => {
      throw new DatabaseNotConfiguredError();
    });
    const unconf = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(unconf.status).toBe(503);
    expect((await unconf.json()).error.code).toBe('DB_NOT_CONFIGURED');

    mocks.findByIdForUser.mockRejectedValueOnce(new Error('db down'));
    const unavail = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(unavail.status).toBe(503);
    expect((await unavail.json()).error.code).toBe('DB_UNAVAILABLE');
  });

  it('returns 401 when unauthenticated and 503 when auth is not configured', async () => {
    const unauth = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(unauth.status).toBe(401);

    mocks.isFirebaseAdminConfigured.mockReturnValue(false);
    const res = await GET(new Request(`${APP_ORIGIN}/api/auth/session`));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe('AUTH_NOT_CONFIGURED');
    expect(new AuthServiceUnavailableError().name).toBe('AuthServiceUnavailableError');
  });
});

describe('DELETE /api/auth/session', () => {
  it('enforces CSRF Origin and clears only the browser cookie without revoking tokens or archiving', async () => {
    const bad = await DELETE(
      new Request(`${APP_ORIGIN}/api/auth/session`, {
        method: 'DELETE',
        headers: {
          Origin: 'https://evil.example',
          Authorization: `Bearer ${VALID_TOKEN}`,
        },
      })
    );
    expect(bad.status).toBe(403);
    expect(bad.headers.get('Cache-Control')).toBe('no-store');

    const ok = await DELETE(
      new Request(`${APP_ORIGIN}/api/auth/session`, {
        method: 'DELETE',
        headers: { Origin: APP_ORIGIN },
      })
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    const setCookie = ok.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sitepilot_session=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Secure');
    expect(mocks.revokeRefreshTokens).not.toHaveBeenCalled();
    expect(mocks.archiveForUser).not.toHaveBeenCalled();
  });
});

describe('synchronizeAuthSession returning-user lifecycle', () => {
  const mockUser = {
    uid: 'uid-alice',
    getIdToken: vi.fn(async () => VALID_TOKEN),
  };

  it('retains existing valid cookie when POST returns 401 RECENT_AUTH_REQUIRED and cookie-only GET succeeds', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'RECENT_AUTH_REQUIRED' } }), { status: 401 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ profile: SAMPLE_PROFILE }), { status: 200 }));

    const result = await synchronizeAuthSession({ user: mockUser, fetchImpl: fetchMock });

    expect(result).toEqual({ status: 'authenticated', error: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const getInit = fetchMock.mock.calls[1]?.[1];
    expect(getInit?.method).toBe('GET');
    expect(getInit?.credentials).toBe('same-origin');
    const getHeaders = new Headers(getInit?.headers);
    expect(getHeaders.get('authorization')).toBeNull();
  });

  it('exposes reauth_required when cookie-only GET returns 401 or 409', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'RECENT_AUTH_REQUIRED' } }), { status: 401 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }), {
          status: 401,
        })
      );

    const result = await synchronizeAuthSession({ user: mockUser, fetchImpl: fetchMock });
    expect(result.status).toBe('reauth_required');
    expect(result.error?.code).toBe('UNAUTHORIZED');
  });

  it('surfaces explicit account_archived and db_unavailable states', async () => {
    const archivedFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'ACCOUNT_ARCHIVED', message: 'Archived' } }), {
        status: 403,
      })
    );
    expect((await synchronizeAuthSession({ user: mockUser, fetchImpl: archivedFetch })).status).toBe(
      'account_archived'
    );

    const dbDownFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'DB_UNAVAILABLE', message: 'Down' } }), {
        status: 503,
      })
    );
    expect((await synchronizeAuthSession({ user: mockUser, fetchImpl: dbDownFetch })).status).toBe(
      'db_unavailable'
    );
  });
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AuthSessionSyncCoordinator cancellation and StrictMode safety (M-1)', () => {
  const userAlice = { uid: 'uid-alice', getIdToken: vi.fn(async () => VALID_TOKEN) } as never;
  const userBob = { uid: 'uid-bob', getIdToken: vi.fn(async () => VALID_TOKEN) } as never;

  it('allows replacement effect to synchronize and complete after StrictMode cleanup cancels pending sync', async () => {
    const first = createDeferred<AuthSessionSyncResult>();
    const second = createDeferred<AuthSessionSyncResult>();
    const states: AuthSessionSyncResult[] = [];
    const syncSpy = vi
      .fn<typeof synchronizeAuthSession>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const coordinator = createAuthSessionSyncCoordinator({
      synchronize: syncSpy,
      isSignupPending: () => false,
      onState: (state) => states.push(state),
    });

    // Effect 1 mounts and starts syncing Alice.
    const effect1 = coordinator.beginEffect();
    effect1.handleAuthStateChanged(userAlice);
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]?.status).toBe('syncing');

    // React StrictMode unmounts Effect 1 while first request is still pending.
    effect1.cleanup();

    // Effect 2 remounts for the exact same UID and must NOT be blocked by cancelled Effect 1.
    const effect2 = coordinator.beginEffect();
    effect2.handleAuthStateChanged(userAlice);
    expect(syncSpy).toHaveBeenCalledTimes(2);

    // Late response from cancelled Effect 1 resolves with an error — must be ignored.
    first.resolve({
      status: 'error',
      error: { code: 'STALE_FAILURE', message: 'Should be ignored' },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(states[states.length - 1]?.status).toBe('syncing');

    // Replacement Effect 2 resolves cleanly and transitions to authenticated.
    second.resolve({ status: 'authenticated', error: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(states[states.length - 1]).toEqual({ status: 'authenticated', error: null });

    // Repeat auth notification for already-completed UID does not trigger duplicate request.
    effect2.handleAuthStateChanged(userAlice);
    expect(syncSpy).toHaveBeenCalledTimes(2);
    effect2.cleanup();
  });

  it('prevents duplicate simultaneous syncs for the same UID while ignoring stale responses after user switch', async () => {
    const aliceDeferred = createDeferred<AuthSessionSyncResult>();
    const bobDeferred = createDeferred<AuthSessionSyncResult>();
    const states: AuthSessionSyncResult[] = [];
    const syncSpy = vi
      .fn<typeof synchronizeAuthSession>()
      .mockReturnValueOnce(aliceDeferred.promise)
      .mockReturnValueOnce(bobDeferred.promise);

    const coordinator = createAuthSessionSyncCoordinator({
      synchronize: syncSpy,
      isSignupPending: () => false,
      onState: (state) => states.push(state),
    });

    const effect = coordinator.beginEffect();
    effect.handleAuthStateChanged(userAlice);
    effect.handleAuthStateChanged(userAlice);
    expect(syncSpy).toHaveBeenCalledTimes(1);

    // User switches to Bob while Alice's sync is still pending.
    effect.handleAuthStateChanged(userBob);
    expect(syncSpy).toHaveBeenCalledTimes(2);

    // Bob finishes first; late Alice response must NOT overwrite Bob's authenticated state.
    bobDeferred.resolve({ status: 'authenticated', error: null });
    await Promise.resolve();
    await Promise.resolve();
    aliceDeferred.resolve({
      status: 'account_archived',
      error: { code: 'ACCOUNT_ARCHIVED', message: 'Stale user' },
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(states[states.length - 1]).toEqual({ status: 'authenticated', error: null });
    effect.cleanup();
  });
});

describe('registerWithEmail signup lifecycle and failure handling (M-2)', () => {
  beforeEach(() => {
    mocks.getPublicFirebaseConfig.mockReturnValue({
      apiKey: 'key',
      authDomain: 'example.firebaseapp.com',
      projectId: 'proj',
      appId: 'app',
    });
  });

  it('updates displayName, refreshes ID token, and completes synchronization on successful signup', async () => {
    const events: string[] = [];
    const states: AuthSessionSyncResult[] = [];
    const syncSpy = vi.fn<typeof synchronizeAuthSession>().mockResolvedValue({
      status: 'authenticated',
      error: null,
    });
    const coordinator = createAuthSessionSyncCoordinator({
      synchronize: syncSpy,
      isSignupPending: isSignupSyncPending,
      onState: (state) => states.push(state),
    });
    const effect = coordinator.beginEffect();

    const fakeUser = {
      uid: 'new-uid',
      getIdToken: vi.fn(async (force?: boolean) => {
        events.push(`getIdToken(${String(force)})`);
        expect(isSignupSyncPending()).toBe(true);
        return 'fresh-token-with-name';
      }),
    };

    mocks.createUserWithEmailAndPassword.mockImplementationOnce(async () => {
      events.push('createUser');
      expect(isSignupSyncPending()).toBe(true);
      effect.handleAuthStateChanged(fakeUser as never);
      return { user: fakeUser };
    });
    mocks.updateProfile.mockImplementationOnce(async () => {
      events.push('updateProfile');
      expect(isSignupSyncPending()).toBe(true);
    });

    const unsubscribe = subscribeSignupComplete((event: SignupSyncEvent) => {
      expect(event.status).toBe('completed');
      expect(event.user).toBe(fakeUser);
      expect(isSignupSyncPending()).toBe(false);
      events.push('signupComplete');
      effect.handleSignupEvent(event);
    });

    try {
      await registerWithEmail({
        displayName: '  New User  ',
        email: 'new@example.com',
        password: 'Password123',
      });
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      unsubscribe();
      effect.cleanup();
    }

    expect(isSignupSyncPending()).toBe(false);
    expect(events).toEqual(['createUser', 'updateProfile', 'getIdToken(true)', 'signupComplete']);
    expect(mocks.updateProfile).toHaveBeenCalledWith(fakeUser, { displayName: 'New User' });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]).toEqual({ status: 'authenticated', error: null });
  });

  it('cleans up signup counter and emits no listener event when createUserWithEmailAndPassword fails', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSignupComplete(listener);
    mocks.createUserWithEmailAndPassword.mockRejectedValueOnce(new Error('auth/email-already-in-use'));

    try {
      await expect(
        registerWithEmail({
          displayName: 'Fail User',
          email: 'taken@example.com',
          password: 'Password123',
        })
      ).rejects.toThrow('auth/email-already-in-use');
    } finally {
      unsubscribe();
    }

    expect(isSignupSyncPending()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('transitions out of syncing to explicit error without signing out when updateProfile fails', async () => {
    const states: AuthSessionSyncResult[] = [];
    const seenUsers: Array<unknown> = [];
    const syncSpy = vi.fn<typeof synchronizeAuthSession>();
    const coordinator = createAuthSessionSyncCoordinator({
      synchronize: syncSpy,
      isSignupPending: isSignupSyncPending,
      onUser: (u) => seenUsers.push(u),
      onState: (state) => states.push(state),
    });
    const effect = coordinator.beginEffect();

    const fakeUser = {
      uid: 'created-uid-update-fail',
      getIdToken: vi.fn(async () => 'token'),
    };
    mocks.createUserWithEmailAndPassword.mockImplementationOnce(async () => {
      effect.handleAuthStateChanged(fakeUser as never);
      return { user: fakeUser };
    });
    mocks.updateProfile.mockRejectedValueOnce(new Error('profile update failed'));

    const unsubscribe = subscribeSignupComplete(effect.handleSignupEvent);
    try {
      await expect(
        registerWithEmail({
          displayName: 'Update Fail',
          email: 'update-fail@example.com',
          password: 'Password123',
        })
      ).rejects.toThrow('profile update failed');
    } finally {
      unsubscribe();
      effect.cleanup();
    }

    expect(isSignupSyncPending()).toBe(false);
    expect(seenUsers[seenUsers.length - 1]).toBe(fakeUser);
    expect(syncSpy).not.toHaveBeenCalled();
    expect(states[0]?.status).toBe('syncing');
    expect(states[states.length - 1]).toEqual({
      status: 'error',
      error: {
        code: 'SIGNUP_PROFILE_SYNC_INCOMPLETE',
        message:
          'Your account was created, but finishing profile setup failed. Please refresh or sign in again.',
      },
    });
  });

  it('transitions out of syncing to explicit error without signing out when getIdToken(true) fails', async () => {
    const states: AuthSessionSyncResult[] = [];
    const syncSpy = vi.fn<typeof synchronizeAuthSession>();
    const coordinator = createAuthSessionSyncCoordinator({
      synchronize: syncSpy,
      isSignupPending: isSignupSyncPending,
      onState: (state) => states.push(state),
    });
    const effect = coordinator.beginEffect();

    const fakeUser = {
      uid: 'created-uid-token-fail',
      getIdToken: vi.fn(async () => {
        throw new Error('token refresh failed');
      }),
    };
    mocks.createUserWithEmailAndPassword.mockImplementationOnce(async () => {
      effect.handleAuthStateChanged(fakeUser as never);
      return { user: fakeUser };
    });
    mocks.updateProfile.mockResolvedValueOnce(undefined);

    const unsubscribe = subscribeSignupComplete(effect.handleSignupEvent);
    try {
      await expect(
        registerWithEmail({
          displayName: 'Token Fail',
          email: 'token-fail@example.com',
          password: 'Password123',
        })
      ).rejects.toThrow('token refresh failed');
    } finally {
      unsubscribe();
      effect.cleanup();
    }

    expect(isSignupSyncPending()).toBe(false);
    expect(syncSpy).not.toHaveBeenCalled();
    expect(states[0]?.status).toBe('syncing');
    expect(states[states.length - 1]?.status).toBe('error');
    expect(states[states.length - 1]?.error?.code).toBe('SIGNUP_PROFILE_SYNC_INCOMPLETE');
  });

  it('releases unsubscribed listeners and isolates throwing listeners during cleanup', async () => {
    const removedListener = vi.fn();
    const throwingListener = vi.fn(() => {
      throw new Error('listener boom');
    });
    const healthyListener = vi.fn();

    const unsubscribeRemoved = subscribeSignupComplete(removedListener);
    const unsubscribeThrowing = subscribeSignupComplete(throwingListener);
    const unsubscribeHealthy = subscribeSignupComplete(healthyListener);
    unsubscribeRemoved();

    const fakeUser = {
      uid: 'listener-uid',
      getIdToken: vi.fn(async () => 'fresh-token'),
    };
    mocks.createUserWithEmailAndPassword.mockResolvedValueOnce({ user: fakeUser });
    mocks.updateProfile.mockResolvedValueOnce(undefined);

    try {
      const returnedUser = await registerWithEmail({
        displayName: 'Listener Check',
        email: 'listener@example.com',
        password: 'Password123',
      });
      expect(returnedUser).toBe(fakeUser);
    } finally {
      unsubscribeThrowing();
      unsubscribeHealthy();
    }

    expect(isSignupSyncPending()).toBe(false);
    expect(removedListener).not.toHaveBeenCalled();
    expect(throwingListener).toHaveBeenCalledTimes(1);
    expect(healthyListener).toHaveBeenCalledTimes(1);
    expect(healthyListener).toHaveBeenCalledWith({ status: 'completed', user: fakeUser });
  });
});
