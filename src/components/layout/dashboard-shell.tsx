'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { ModeToggle } from '@/components/brand/mode-toggle';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/features/auth/auth-context';
import { cn } from '@/lib/utils/cn';
import type { InterfaceMode } from '@/types/domain';

const navItems = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/dashboard/sites', label: 'Websites', icon: Globe },
  { href: '/dashboard/fixes', label: 'Fixes', icon: ShieldCheck },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

export const DashboardModeContext = React.createContext<{
  mode: InterfaceMode;
  setMode: (mode: InterfaceMode) => void;
}>({
  mode: 'simple',
  setMode: () => {},
});

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, configured, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [mode, setMode] = React.useState<InterfaceMode>('simple');

  React.useEffect(() => {
    if (configured && !loading && !user) {
      const next = encodeURIComponent(pathname || '/dashboard');
      router.replace(`/login?next=${next}`);
    }
  }, [configured, loading, user, pathname, router]);

  async function handleLogout() {
    await logout();
    router.replace('/');
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-xs text-text-secondary">
        Verifying session…
      </div>
    );
  }

  if (!configured) {
    return (
      <div className="flex min-h-screen flex-col bg-canvas bg-grid-subtle">
        <header className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo href="/" />
          <Link href="/">
            <Button variant="ghost" size="sm">
              Back to home
            </Button>
          </Link>
        </header>
        <main className="flex flex-1 items-center justify-center px-4 py-12">
          <Card className="w-full max-w-lg border-border-strong">
            <CardContent className="space-y-5 p-6 sm:p-8">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-300">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-bold text-text-primary">
                  Protected Dashboard Route
                </h1>
                <p className="text-xs leading-relaxed text-text-secondary">
                  This dashboard is strictly protected and never uses mock sessions or unauthenticated
                  fallback data. Because Firebase Authentication is not configured yet in this Stage 1
                  environment, access remains locked until real cloud credentials are added.
                </p>
              </div>
              <Alert variant="info" title="Required to unlock live dashboard access">
                Configure <code className="font-mono text-[11px]">NEXT_PUBLIC_FIREBASE_*</code> and{' '}
                <code className="font-mono text-[11px]">GOOGLE_CLOUD_PROJECT</code> in{' '}
                <code className="font-mono text-[11px]">.env.local</code>, and configure PostgreSQL
                via Firebase SQL Connect for saved website projects.
              </Alert>
              <div className="flex flex-wrap gap-2.5 pt-1">
                <Link href="/login">
                  <Button size="sm">View sign-in page</Button>
                </Link>
                <Link href="/signup">
                  <Button variant="outline" size="sm">
                    View registration page
                  </Button>
                </Link>
                <Link href="/">
                  <Button variant="ghost" size="sm">
                    Return to landing page
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-xs text-text-secondary">
        Redirecting to sign in…
      </div>
    );
  }

  return (
    <DashboardModeContext.Provider value={{ mode, setMode }}>
      <div className="flex min-h-screen bg-canvas">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-border-subtle bg-surface lg:flex">
          <div className="flex h-16 items-center border-b border-border-subtle px-5">
            <Logo href="/dashboard" />
          </div>
          <nav aria-label="Dashboard navigation" className="flex-1 space-y-1 p-3">
            {navItems.map(({ href, label, icon: Icon }) => {
              const active =
                href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                    active
                      ? 'bg-blue-500/15 text-blue-200 border border-blue-500/25'
                      : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary border border-transparent'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-border-subtle p-4 space-y-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-text-primary">
                {user.displayName || 'Account'}
              </p>
              <p className="truncate text-[11px] text-text-muted">{user.email}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start"
              onClick={handleLogout}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/70"
              onClick={() => setSidebarOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative flex w-64 flex-col border-r border-border-subtle bg-surface">
              <div className="flex h-16 items-center justify-between border-b border-border-subtle px-4">
                <Logo href="/dashboard" />
                <button
                  type="button"
                  aria-label="Close sidebar"
                  onClick={() => setSidebarOpen(false)}
                  className="rounded-lg p-1.5 text-text-secondary hover:text-text-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav aria-label="Mobile dashboard navigation" className="flex-1 space-y-1 p-3">
                {navItems.map(({ href, label, icon: Icon }) => {
                  const active =
                    href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setSidebarOpen(false)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                        active
                          ? 'bg-blue-500/15 text-blue-200 border border-blue-500/25'
                          : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary border border-transparent'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {label}
                    </Link>
                  );
                })}
              </nav>
              <div className="border-t border-border-subtle p-4">
                <Button variant="outline" size="sm" className="w-full" onClick={handleLogout}>
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </Button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-border-subtle bg-canvas/90 px-4 backdrop-blur-md sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setSidebarOpen(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:text-text-primary lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="text-xs font-medium text-text-secondary hidden sm:inline">
                Workspace
              </span>
            </div>
            <div className="flex items-center gap-3">
              <ModeToggle mode={mode} onChange={setMode} />
            </div>
          </header>

          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
            {children}
          </main>
        </div>
      </div>
    </DashboardModeContext.Provider>
  );
}
