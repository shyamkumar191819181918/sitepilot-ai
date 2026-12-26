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
import { signupSchema } from '@/lib/validation/schemas';
import { formatFirebaseAuthError, registerWithEmail } from '@/lib/firebase/client';

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { configured, user } = useAuth();
  const prefilledUrl = searchParams.get('url');

  const [displayName, setDisplayName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (user) {
      const target = prefilledUrl
        ? `/dashboard/sites?url=${encodeURIComponent(prefilledUrl)}`
        : '/dashboard';
      router.replace(target);
    }
  }, [user, router, prefilledUrl]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = signupSchema.safeParse({
      displayName,
      email,
      password,
      confirmPassword,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your registration details.');
      return;
    }

    setSubmitting(true);
    try {
      await registerWithEmail({
        displayName: parsed.data.displayName,
        email: parsed.data.email,
        password: parsed.data.password,
      });
      const target = prefilledUrl
        ? `/dashboard/sites?url=${encodeURIComponent(prefilledUrl)}`
        : '/dashboard';
      router.replace(target);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Create your free account"
      description="Register with email and password, or continue with Google."
      firebaseConfigured={configured}
      footer={
        <>
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-blue-400 hover:text-blue-300">
            Sign in
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {prefilledUrl && (
          <Alert variant="info" title="Website URL ready">
            After signing in, you can register{' '}
            <span className="font-mono break-all">{prefilledUrl}</span> in your dashboard.
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <Alert variant="error" title="Registration failed">
              {error}
            </Alert>
          )}

          <div>
            <Label htmlFor="signup-name">Full name</Label>
            <Input
              id="signup-name"
              name="displayName"
              autoComplete="name"
              placeholder="Your name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <Label htmlFor="signup-email">Email address</Label>
            <Input
              id="signup-email"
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
            <Label htmlFor="signup-password">Password</Label>
            <Input
              id="signup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters with letters & numbers"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <Label htmlFor="signup-confirm">Confirm password</Label>
            <Input
              id="signup-confirm"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              placeholder="Re-enter your password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            loading={submitting}
            disabled={!configured || submitting}
          >
            Create account
          </Button>
        </form>

        <div className="relative">
          <div className="absolute inset-0 flex items-center" aria-hidden="true">
            <span className="w-full border-t border-border-subtle" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase">
            <span className="bg-surface px-2.5 text-text-muted">Or sign up with</span>
          </div>
        </div>

        <GoogleSignInButton
          label="Sign up with Google"
          disabled={!configured || submitting}
          onSuccess={() =>
            router.replace(
              prefilledUrl
                ? `/dashboard/sites?url=${encodeURIComponent(prefilledUrl)}`
                : '/dashboard'
            )
          }
          onError={(msg) => setError(msg)}
        />
      </div>
    </AuthShell>
  );
}

export default function SignupPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-xs text-text-secondary">
          Loading registration…
        </div>
      }
    >
      <SignupForm />
    </React.Suspense>
  );
}
