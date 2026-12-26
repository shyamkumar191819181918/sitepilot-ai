'use client';

import * as React from 'react';
import Link from 'next/link';
import { AuthShell } from '@/features/auth/auth-shell';
import { useAuth } from '@/features/auth/auth-context';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { forgotPasswordSchema } from '@/lib/validation/schemas';
import { formatFirebaseAuthError, requestPasswordReset } from '@/lib/firebase/client';

export default function ForgotPasswordPage() {
  const { configured } = useAuth();
  const [email, setEmail] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSent(false);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      await requestPasswordReset(parsed.data.email);
      setSent(true);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Reset your password"
      description="Enter the email address for your account to receive a password recovery link."
      firebaseConfigured={configured}
      footer={
        <>
          Remembered your password?{' '}
          <Link href="/login" className="font-medium text-blue-400 hover:text-blue-300">
            Back to sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <Alert variant="error" title="Could not send reset email">
            {error}
          </Alert>
        )}

        {sent && (
          <Alert variant="success" title="Recovery email requested">
            If an account exists for <span className="font-mono">{email}</span>, a password reset
            link has been sent by Firebase Authentication. Check your inbox and spam folder.
          </Alert>
        )}

        <div>
          <Label htmlFor="reset-email">Email address</Label>
          <Input
            id="reset-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
          />
        </div>

        <Button
          type="submit"
          className="w-full"
          loading={submitting}
          disabled={!configured || submitting}
        >
          Send recovery link
        </Button>
      </form>
    </AuthShell>
  );
}
