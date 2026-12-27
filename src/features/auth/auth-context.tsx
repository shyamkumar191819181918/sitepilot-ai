'use client';

import * as React from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { isFirebaseClientConfigured } from '@/lib/env/client';
import {
  getFirebaseClientAuth,
  isSignupSyncPending,
  signOutUser,
  subscribeSignupComplete,
  type SignupSyncEvent,
} from '@/lib/firebase/client';

export type AuthSessionStatus =
  | 'unauthenticated'
  | 'syncing'
  | 'authenticated'
  | 'reauth_required'
  | 'account_archived'
  | 'db_unavailable'
  | 'error';

export interface AuthSessionError {
  code: string;
  message: string;
}

export interface AuthSessionSyncResult {
  status: AuthSessionStatus;
  error: AuthSessionError | null;
}

export interface AuthContextValue {
  user: User | null;
  loading: boolean;
  configured: boolean;
  sessionStatus: AuthSessionStatus;
  sessionError: AuthSessionError | null;
  getIdToken: () => Promise<string | null>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

async function parseErrorPayload(
  response: Response
): Promise<{ code: string | null; message: string | null }> {
  try {
    const data = (await response.json()) as {
      error?: { code?: unknown; message?: unknown };
    };
    const code = typeof data?.error?.code === 'string' ? data.error.code : null;
    const message = typeof data?.error?.message === 'string' ? data.error.message : null;
    return { code, message };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * Synchronizes the browser's HttpOnly Firebase session cookie with the backend.
 *
 * Returning-user behavior:
 * - On `401 RECENT_AUTH_REQUIRED` from `POST /api/auth/session`, checks whether
 *   the existing HttpOnly session cookie is still valid via `GET /api/auth/session`
 *   with NO `Authorization` header.
 * - Retains the existing session when GET succeeds.
 * - Surfaces explicit `reauth_required`, `account_archived`, `db_unavailable`,
 *   or `error` states without triggering automatic logout loops.
 */
export async function synchronizeAuthSession(params: {
  user: Pick<User, 'uid' | 'getIdToken'>;
  fetchImpl?: typeof fetch;
  forceRefreshToken?: boolean;
}): Promise<AuthSessionSyncResult> {
  const fetchFn = params.fetchImpl ?? fetch;

  let idToken: string;
  try {
    idToken = await params.user.getIdToken(params.forceRefreshToken ?? false);
  } catch {
    return {
      status: 'reauth_required',
      error: {
        code: 'TOKEN_REFRESH_FAILED',
        message: 'Unable to retrieve authentication token. Please sign in again.',
      },
    };
  }

  let postRes: Response;
  try {
    postRes = await fetchFn('/api/auth/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
  } catch {
    return {
      status: 'db_unavailable',
      error: {
        code: 'SESSION_NETWORK_ERROR',
        message: 'Unable to reach the session service. Please check your connection and try again.',
      },
    };
  }

  if (postRes.ok) {
    return { status: 'authenticated', error: null };
  }

  const postErr = await parseErrorPayload(postRes);

  if (postRes.status === 403 && postErr.code === 'ACCOUNT_ARCHIVED') {
    return {
      status: 'account_archived',
      error: {
        code: 'ACCOUNT_ARCHIVED',
        message: postErr.message ?? 'This account has been archived and cannot be used.',
      },
    };
  }

  if (postRes.status === 503) {
    return {
      status: 'db_unavailable',
      error: {
        code: postErr.code ?? 'DB_UNAVAILABLE',
        message: postErr.message ?? 'Authentication or profile service is temporarily unavailable.',
      },
    };
  }

  if (postRes.status === 401 && postErr.code === 'RECENT_AUTH_REQUIRED') {
    let getRes: Response;
    try {
      // Check existing HttpOnly session cookie ONLY — never attach Bearer token.
      getRes = await fetchFn('/api/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
      });
    } catch {
      return {
        status: 'db_unavailable',
        error: {
          code: 'SESSION_NETWORK_ERROR',
          message: 'Unable to verify existing session. Please check your connection and try again.',
        },
      };
    }

    if (getRes.ok) {
      return { status: 'authenticated', error: null };
    }

    const getErr = await parseErrorPayload(getRes);

    if (getRes.status === 401 || getRes.status === 409) {
      return {
        status: 'reauth_required',
        error: {
          code: getErr.code ?? 'RECENT_AUTH_REQUIRED',
          message:
            getErr.message ?? 'Your session has expired. Please sign in again to continue.',
        },
      };
    }

    if (getRes.status === 403 && getErr.code === 'ACCOUNT_ARCHIVED') {
      return {
        status: 'account_archived',
        error: {
          code: 'ACCOUNT_ARCHIVED',
          message: getErr.message ?? 'This account has been archived and cannot be used.',
        },
      };
    }

    if (getRes.status === 503) {
      return {
        status: 'db_unavailable',
        error: {
          code: getErr.code ?? 'DB_UNAVAILABLE',
          message:
            getErr.message ?? 'Authentication or profile service is temporarily unavailable.',
        },
      };
    }

    return {
      status: 'error',
      error: {
        code: getErr.code ?? 'SESSION_VERIFY_FAILED',
        message: getErr.message ?? 'Unable to verify your current session.',
      },
    };
  }

  if (postRes.status === 401) {
    return {
      status: 'reauth_required',
      error: {
        code: postErr.code ?? 'UNAUTHORIZED',
        message: postErr.message ?? 'Please sign in again to continue.',
      },
    };
  }

  return {
    status: 'error',
    error: {
      code: postErr.code ?? 'SESSION_SYNC_FAILED',
      message: postErr.message ?? 'Unable to synchronize your session.',
    },
  };
}

export interface AuthSessionSyncCoordinatorOptions {
  synchronize?: typeof synchronizeAuthSession;
  isSignupPending?: () => boolean;
  onUser?: (user: User | null) => void;
  onState: (state: AuthSessionSyncResult) => void;
}

export interface AuthSessionEffectHandle {
  syncUser: (user: User) => Promise<void>;
  handleAuthStateChanged: (nextUser: User | null) => void;
  handleSignupEvent: (event: SignupSyncEvent) => void;
  cleanup: () => void;
}

export interface AuthSessionSyncCoordinator {
  beginEffect: () => AuthSessionEffectHandle;
  reset: () => void;
}

/**
 * Coordinates auth-state and signup session synchronization across React effect
 * lifecycles (including StrictMode double-mount/unmount):
 *
 * - Separates `inFlightUid` from `completedUid`; a UID is never marked complete
 *   until synchronization reaches a terminal state without cancellation.
 * - Effect cleanup clears only the in-flight entry owned by that effect and
 *   advances the sequence counter so stale responses are ignored and a
 *   replacement effect can synchronize immediately.
 * - Post-creation signup failures transition out of `syncing` into an explicit
 *   error state without signing out the newly created Firebase user.
 */
export function createAuthSessionSyncCoordinator(
  options: AuthSessionSyncCoordinatorOptions
): AuthSessionSyncCoordinator {
  const synchronize = options.synchronize ?? synchronizeAuthSession;
  const isSignupPending = options.isSignupPending ?? isSignupSyncPending;

  let completedUid: string | null = null;
  let inFlightUid: string | null = null;
  let inFlightSeq: number | null = null;
  let seq = 0;

  return {
    beginEffect() {
      let cancelled = false;
      const ownedSeqs = new Set<number>();

      const syncUser = async (targetUser: User): Promise<void> => {
        if (completedUid === targetUser.uid || inFlightUid === targetUser.uid) {
          return;
        }
        inFlightUid = targetUser.uid;
        const mySeq = ++seq;
        inFlightSeq = mySeq;
        ownedSeqs.add(mySeq);
        options.onState({ status: 'syncing', error: null });

        let result: AuthSessionSyncResult;
        try {
          result = await synchronize({ user: targetUser });
        } catch {
          result = {
            status: 'error',
            error: {
              code: 'SESSION_SYNC_FAILED',
              message: 'Unable to synchronize your session.',
            },
          };
        }

        if (cancelled || seq !== mySeq) {
          return;
        }

        inFlightUid = null;
        inFlightSeq = null;
        completedUid = targetUser.uid;
        options.onState(result);
      };

      const handleAuthStateChanged = (nextUser: User | null): void => {
        options.onUser?.(nextUser);

        if (!nextUser) {
          seq += 1;
          inFlightUid = null;
          inFlightSeq = null;
          completedUid = null;
          options.onState({ status: 'unauthenticated', error: null });
          return;
        }

        if (completedUid === nextUser.uid || inFlightUid === nextUser.uid) {
          return;
        }

        if (isSignupPending()) {
          // Defer session bootstrap until registerWithEmail completes or fails
          // after account creation.
          options.onState({ status: 'syncing', error: null });
          return;
        }

        void syncUser(nextUser);
      };

      const handleSignupEvent = (event: SignupSyncEvent): void => {
        if (cancelled) return;
        options.onUser?.(event.user);

        if (event.status === 'failed') {
          seq += 1;
          inFlightUid = null;
          inFlightSeq = null;
          completedUid = event.user.uid;
          options.onState({
            status: 'error',
            error: {
              code: event.code,
              message: event.message,
            },
          });
          return;
        }

        void syncUser(event.user);
      };

      const cleanup = (): void => {
        cancelled = true;
        if (inFlightSeq !== null && ownedSeqs.has(inFlightSeq)) {
          inFlightUid = null;
          inFlightSeq = null;
        }
        seq += 1;
      };

      return { syncUser, handleAuthStateChanged, handleSignupEvent, cleanup };
    },

    reset(): void {
      seq += 1;
      inFlightUid = null;
      inFlightSeq = null;
      completedUid = null;
    },
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isFirebaseClientConfigured();
  const [user, setUser] = React.useState<User | null>(null);
  const [resolved, setResolved] = React.useState<boolean>(!configured);
  const [sessionStatus, setSessionStatus] = React.useState<AuthSessionStatus>('unauthenticated');
  const [sessionError, setSessionError] = React.useState<AuthSessionError | null>(null);
  const loading = configured && !resolved;
  const coordinatorRef = React.useRef<AuthSessionSyncCoordinator | null>(null);

  if (!coordinatorRef.current) {
    coordinatorRef.current = createAuthSessionSyncCoordinator({
      onUser: (nextUser) => {
        setUser(nextUser);
        setResolved(true);
      },
      onState: (state) => {
        setSessionStatus(state.status);
        setSessionError(state.error);
      },
    });
  }

  React.useEffect(() => {
    if (!configured) return;

    const auth = getFirebaseClientAuth();
    if (!auth) return;

    const coordinator = coordinatorRef.current;
    if (!coordinator) return;

    const handle = coordinator.beginEffect();
    const unsubscribeAuth = onAuthStateChanged(auth, handle.handleAuthStateChanged);
    const unsubscribeSignup = subscribeSignupComplete(handle.handleSignupEvent);

    return () => {
      handle.cleanup();
      unsubscribeAuth();
      unsubscribeSignup();
    };
  }, [configured]);

  const getIdToken = React.useCallback(async (): Promise<string | null> => {
    if (!user) return null;
    try {
      return await user.getIdToken();
    } catch {
      return null;
    }
  }, [user]);

  const logout = React.useCallback(async () => {
    coordinatorRef.current?.reset();
    await signOutUser();
    try {
      await fetch('/api/auth/session', { method: 'DELETE', credentials: 'same-origin' });
    } catch {
      // Ignore network errors while clearing optional session cookie
    }
    setUser(null);
    setSessionStatus('unauthenticated');
    setSessionError(null);
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      configured,
      sessionStatus,
      sessionError,
      getIdToken,
      logout,
    }),
    [user, loading, configured, sessionStatus, sessionError, getIdToken, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
