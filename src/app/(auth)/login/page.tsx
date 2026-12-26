'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthShell } from '@/features/auth/auth-shell';
import { GoogleSignInButton } from '@/features/auth/google-signin-button';
import { useAuth } from '@/features/auth/auth-context';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { loginSchema } from '@/lib/validation/schemas';
import { formatFirebaseAuthError, loginWithEmail } from '@/lib/firebase/client';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { configured, user } = useAuth();
  const nextParam = searchParams.get('next');
  const safeNext = nextParam && nextParam.startsWith('/dashboard') ? nextParam : '/dashboard';

  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (user) {
      router.replace(safeNext);
    }
  }, [user, router, safeNext]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your login details.');
      return;
    }

    setSubmitting(true);
    try {
      await loginWithEmail(parsed.data);
      router.replace(safeNext);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Sign in to SitePilot AI"
      description="Access your website projects, audit history, and review workspace."
      firebaseConfigured={configured}
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link href="/signup" className="font-medium text-blue-400 hover:text-blue-300">
            Create a free account
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <Alert variant="error" title="Sign in failed">
              {error}
            </Alert>
          )}

          <div>
            <Label htmlFor="login-email">Email address</Label>
            <Input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor="login-password" className="mb-0">
                Password
              </Label>
              <Link
                href="/forgot-password"
                className="text-[11px] font-medium text-blue-400 hover:text-blue-300"
              >
                Forgot password?
              </Link>
            </div>
            <Input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            loading={submitting}
            disabled={!configured || submitting}
          >
            Sign in with email
          </Button>
        </form>

        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden="true">
            <span className="w-full border-t border-border-subtle" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase">
            <span className="bg-surface px-2.5 text-text-muted">Or continue with</span>
          </div>
        </div>

        <GoogleSignInButton
          disabled={!configured || submitting}
          onSuccess={() => router.replace(safeNext)}
          onError={(msg) => setError(msg)}
        />
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-xs text-text-secondary">
          Loading sign-in…
        </div>
      }
    >
      <LoginForm />
    </React.Suspense>
  );
}
