import 'server-only';

import { initializeApp, getApps, getApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { cookies } from 'next/headers';
import { getServerConfig, isFirebaseAdminConfigured } from '@/lib/env/server';

export class AuthServiceUnavailableError extends Error {
  constructor() {
    super(
      'Server-side Firebase Authentication verification is not configured. Set GOOGLE_CLOUD_PROJECT and Firebase credentials before using protected API routes.'
    );
    this.name = 'AuthServiceUnavailableError';
  }
}

export interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  signInProvider: string | null;
}

function getAdminApp(): App {
  if (!isFirebaseAdminConfigured()) {
    throw new AuthServiceUnavailableError();
  }
  const cfg = getServerConfig();
  return getApps().length > 0
    ? getApp()
    : initializeApp({ projectId: cfg.gcpProjectId ?? undefined });
}

export function getFirebaseAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

function mapDecodedToken(decoded: DecodedIdToken): VerifiedUser {
  return {
    uid: decoded.uid,
    email: decoded.email ?? null,
    emailVerified: Boolean(decoded.email_verified),
    displayName: typeof decoded.name === 'string' ? decoded.name : null,
    signInProvider: decoded.firebase?.sign_in_provider ?? null,
  };
}

/**
 * Strictly parses an HTTP `Authorization` header using the Bearer scheme
 * (case-insensitive). Rejects blank, malformed, non-Bearer, tab-separated, or
 * whitespace-containing tokens.
 */
export function parseStrictBearerToken(authHeader: string): string | null {
  const match = /^Bearer[ ]+(\S+)$/i.exec(authHeader.trim());
  if (!match) return null;
  const token = match[1];
  if (!token || /\s/.test(token)) return null;
  return token;
}

/**
 * Verifies the caller's identity strictly from a Firebase ID token
 * (`Authorization: Bearer <token>`) or an HttpOnly Firebase session cookie.
 *
 * When an `Authorization` header is present (even if blank or malformed), this
 * function never falls back to a session cookie.
 * Never trusts client-supplied user IDs or unverified JWT decoding.
 */
export async function verifyRequestUser(request?: Request): Promise<VerifiedUser | null> {
  if (!isFirebaseAdminConfigured()) {
    throw new AuthServiceUnavailableError();
  }

  const adminAuth = getFirebaseAdminAuth();
  const cfg = getServerConfig();

  const authHeader = request?.headers.get('authorization') ?? null;
  if (authHeader !== null) {
    const idToken = parseStrictBearerToken(authHeader);
    if (!idToken) {
      return null;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(idToken, true);
      return mapDecodedToken(decoded);
    } catch {
      return null;
    }
  }

  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(cfg.sessionCookieName)?.value;
  if (sessionCookie) {
    try {
      const decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
      return mapDecodedToken(decoded);
    } catch {
      return null;
    }
  }

  return null;
}
