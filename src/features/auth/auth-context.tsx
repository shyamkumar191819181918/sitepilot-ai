'use client';

import * as React from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { isFirebaseClientConfigured } from '@/lib/env/client';
import { getFirebaseClientAuth, signOutUser } from '@/lib/firebase/client';

export interface AuthContextValue {
  user: User | null;
  loading: boolean;
  configured: boolean;
  getIdToken: () => Promise<string | null>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isFirebaseClientConfigured();
  const [user, setUser] = React.useState<User | null>(null);
  const [resolved, setResolved] = React.useState<boolean>(!configured);
  const loading = configured && !resolved;

  React.useEffect(() => {
    if (!configured) return;

    const auth = getFirebaseClientAuth();
    if (!auth) return;

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setResolved(true);

      // Sync HttpOnly session cookie best-effort when backend auth is configured
      try {
        if (nextUser) {
          const idToken = await nextUser.getIdToken();
          await fetch('/api/auth/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken }),
          });
        }
      } catch {
        // Backend verification may return 503 before cloud credentials are configured.
      }
    });

    return () => unsubscribe();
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
    await signOutUser();
    try {
      await fetch('/api/auth/session', { method: 'DELETE' });
    } catch {
      // Ignore network errors while clearing optional session cookie
    }
    setUser(null);
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({ user, loading, configured, getIdToken, logout }),
    [user, loading, configured, getIdToken, logout]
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
