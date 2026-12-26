import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';

export function AuthShell({
  title,
  description,
  firebaseConfigured,
  children,
  footer,
}: {
  title: string;
  description: string;
  firebaseConfigured: boolean;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas bg-grid-subtle">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo href="/" />
        <Link
          href="/"
          className="text-xs font-medium text-text-secondary hover:text-text-primary transition-colors"
        >
          Back to home
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-5">
          <div className="space-y-1.5 text-center">
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">{title}</h1>
            <p className="text-xs leading-relaxed text-text-secondary">{description}</p>
          </div>

          {!firebaseConfigured && (
            <Alert variant="warning" title="Firebase Authentication not configured yet">
              Local setup is in Stage 1 without live cloud credentials. Add your{' '}
              <code className="font-mono text-[11px]">NEXT_PUBLIC_FIREBASE_*</code> values in{' '}
              <code className="font-mono text-[11px]">.env.local</code> after provisioning Firebase
              Authentication to enable live sign-in, registration, and password recovery. No mock
              sessions are created.
            </Alert>
          )}

          <Card className="border-border-strong/70">
            <CardContent className="p-6">{children}</CardContent>
          </Card>

          <div className="text-center text-xs text-text-secondary">{footer}</div>

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-400" aria-hidden="true" />
            Protected by Firebase Authentication · Zero passwords stored by SitePilot servers
          </p>
        </div>
      </main>
    </div>
  );
}
