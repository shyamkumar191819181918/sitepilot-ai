import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthServiceUnavailableError,
  getFirebaseAdminAuth,
  verifyRequestUser,
} from '@/lib/firebase/admin';
import { getServerConfig } from '@/lib/env/server';

const sessionBodySchema = z.object({
  idToken: z.string().min(20).max(8192),
});

const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  try {
    const user = await verifyRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Not authenticated.' } },
        { status: 401 }
      );
    }
    return NextResponse.json({ user });
  } catch (err) {
    if (err instanceof AuthServiceUnavailableError) {
      return NextResponse.json(
        { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: { code: 'AUTH_ERROR', message: 'Unable to verify session.' } },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = sessionBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_INPUT', message: 'A valid Firebase ID token is required.' } },
      { status: 400 }
    );
  }

  try {
    const adminAuth = getFirebaseAdminAuth();
    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken, true);
    const sessionCookie = await adminAuth.createSessionCookie(parsed.data.idToken, {
      expiresIn: FIVE_DAYS_MS,
    });

    const cfg = getServerConfig();
    const response = NextResponse.json({
      user: {
        uid: decoded.uid,
        email: decoded.email ?? null,
        emailVerified: Boolean(decoded.email_verified),
        displayName: typeof decoded.name === 'string' ? decoded.name : null,
      },
    });

    response.cookies.set(cfg.sessionCookieName, sessionCookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cfg.nodeEnv === 'production',
      path: '/',
      maxAge: Math.floor(FIVE_DAYS_MS / 1000),
    });

    return response;
  } catch (err) {
    if (err instanceof AuthServiceUnavailableError) {
      return NextResponse.json(
        { error: { code: 'AUTH_NOT_CONFIGURED', message: err.message } },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: { code: 'INVALID_TOKEN', message: 'Unable to verify authentication token.' } },
      { status: 401 }
    );
  }
}

export async function DELETE() {
  const cfg = getServerConfig();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(cfg.sessionCookieName, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: cfg.nodeEnv === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}
