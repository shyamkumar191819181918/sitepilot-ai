'use client';

import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { getPublicFirebaseConfig } from '@/lib/env/client';

export class FirebaseNotConfiguredError extends Error {
  constructor() {
    super(
      'Firebase Authentication is not configured yet. Add your Firebase Web App values to .env.local to enable live sign-in.'
    );
    this.name = 'FirebaseNotConfiguredError';
  }
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

export function getFirebaseClientApp(): FirebaseApp | null {
  const cfg = getPublicFirebaseConfig();
  if (!cfg) return null;
  if (cachedApp) return cachedApp;
  cachedApp = getApps().length > 0 ? getApp() : initializeApp(cfg);
  return cachedApp;
}

export function getFirebaseClientAuth(): Auth | null {
  const app = getFirebaseClientApp();
  if (!app) return null;
  if (cachedAuth) return cachedAuth;
  cachedAuth = getAuth(app);
  return cachedAuth;
}

function requireAuth(): Auth {
  const auth = getFirebaseClientAuth();
  if (!auth) throw new FirebaseNotConfiguredError();
  return auth;
}

export function formatFirebaseAuthError(error: unknown): string {
  if (error instanceof FirebaseNotConfiguredError) return error.message;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your details and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Please choose a stronger password (at least 8 characters with letters and numbers).';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment before trying again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups or open this app in a standalone tab.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in popup was closed before completing.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorised for Firebase Authentication.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in your Firebase project yet.';
    case 'auth/network-request-failed':
      return 'Network error while contacting authentication service. Please check your connection.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.';
  }
}

export type SignupSyncEvent =
  | { status: 'completed'; user: User }
  | { status: 'failed'; user: User; code: string; message: string };

type SignupSyncListener = (event: SignupSyncEvent) => void;

let activeSignupCount = 0;
const signupSyncListeners = new Set<SignupSyncListener>();

export function isSignupSyncPending(): boolean {
  return activeSignupCount > 0;
}

export function subscribeSignupComplete(listener: SignupSyncListener): () => void {
  signupSyncListeners.add(listener);
  return () => {
    signupSyncListeners.delete(listener);
  };
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
}): Promise<User> {
  let createdUser: User | null = null;
  let finalEvent: SignupSyncEvent | null = null;
  activeSignupCount += 1;
  try {
    const auth = requireAuth();
    const credential = await createUserWithEmailAndPassword(auth, params.email, params.password);
    createdUser = credential.user;
    const trimmedDisplayName = params.displayName.trim();
    if (trimmedDisplayName) {
      await updateProfile(credential.user, { displayName: trimmedDisplayName });
    }
    // Force-refresh ID token so updated displayName claim is present before
    // /api/auth/session bootstraps the PostgreSQL profile row.
    await credential.user.getIdToken(true);
    finalEvent = { status: 'completed', user: credential.user };
    return credential.user;
  } catch (err) {
    if (createdUser) {
      finalEvent = {
        status: 'failed',
        user: createdUser,
        code: 'SIGNUP_PROFILE_SYNC_INCOMPLETE',
        message:
          'Your account was created, but finishing profile setup failed. Please refresh or sign in again.',
      };
    }
    throw err;
  } finally {
    activeSignupCount = Math.max(0, activeSignupCount - 1);
    if (finalEvent && activeSignupCount === 0) {
      const listeners = Array.from(signupSyncListeners);
      for (const listener of listeners) {
        try {
          listener(finalEvent);
        } catch {
          // Ensure a listener exception never breaks cleanup or masks the signup result.
        }
      }
    }
  }
}

export async function loginWithEmail(params: {
  email: string;
  password: string;
}): Promise<User> {
  const auth = requireAuth();
  const credential = await signInWithEmailAndPassword(auth, params.email, params.password);
  return credential.user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const auth = requireAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

/**
 * Additional Google Sign-In option via popup only (never signInWithRedirect).
 * Redirects 127.0.0.1 to localhost before popup so authorized domain checks match.
 */
export async function loginWithGoogle(): Promise<User | null> {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const target = new URL(window.location.href);
    target.hostname = 'localhost';
    window.location.replace(target.toString());
    return null;
  }

  const auth = requireAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  return credential.user;
}

export async function signOutUser(): Promise<void> {
  const auth = getFirebaseClientAuth();
  if (auth) {
    await signOut(auth);
  }
}

export async function getCurrentIdToken(): Promise<string | null> {
  const auth = getFirebaseClientAuth();
  if (!auth?.currentUser) return null;
  return auth.currentUser.getIdToken();
}
