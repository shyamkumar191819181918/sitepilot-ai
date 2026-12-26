import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/brand/logo';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 text-center">
      <Logo href="/" className="mb-8" />
      <p className="font-mono text-xs font-semibold uppercase tracking-widest text-blue-400">
        404 · Not found
      </p>
      <h1 className="mt-2 text-2xl font-bold text-text-primary">
        This page could not be found
      </h1>
      <p className="mt-2 max-w-md text-xs leading-relaxed text-text-secondary">
        The link may be outdated, or the feature may belong to an upcoming release stage.
      </p>
      <div className="mt-6 flex gap-3">
        <Link href="/">
          <Button size="sm">Return home</Button>
        </Link>
        <Link href="/dashboard">
          <Button variant="outline" size="sm">
            Dashboard
          </Button>
        </Link>
      </div>
    </div>
  );
}
