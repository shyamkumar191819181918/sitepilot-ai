export interface PublicFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId?: string;
}

function cleanPlaceholder(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed.startsWith('your-')) {
    return '';
  }
  return trimmed;
}

export function getPublicFirebaseConfig(): PublicFirebaseConfig | null {
  const apiKey = cleanPlaceholder(process.env.NEXT_PUBLIC_FIREBASE_API_KEY);
  const authDomain = cleanPlaceholder(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN);
  const projectId = cleanPlaceholder(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  const appId = cleanPlaceholder(process.env.NEXT_PUBLIC_FIREBASE_APP_ID);
  const messagingSenderId = cleanPlaceholder(
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
  );

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(messagingSenderId ? { messagingSenderId } : {}),
  };
}

export function isFirebaseClientConfigured(): boolean {
  return getPublicFirebaseConfig() !== null;
}

export function getPublicAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL?.trim() || 'http://localhost:8080';
}
