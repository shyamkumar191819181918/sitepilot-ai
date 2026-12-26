import Link from 'next/link';
import { Logo } from '@/components/brand/logo';

export function MarketingFooter() {
  return (
    <footer className="border-t border-border-subtle bg-surface/60">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="grid gap-8 md:grid-cols-3">
          <div className="space-y-3">
            <Logo href="/" showTagline />
            <p className="max-w-xs text-xs leading-relaxed text-text-secondary">
              Free, evidence-first website analysis and improvement platform. Built for
              small-business owners, freelancers, and web agencies.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <h3 className="font-semibold text-text-primary">Product</h3>
            <ul className="space-y-2 text-text-secondary">
              <li>
                <a href="#how-it-works" className="hover:text-text-primary transition-colors">
                  How it works
                </a>
              </li>
              <li>
                <a href="#categories" className="hover:text-text-primary transition-colors">
                  Audit categories
                </a>
              </li>
              <li>
                <a href="#sample-report" className="hover:text-text-primary transition-colors">
                  Example report
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-text-primary transition-colors">
                  FAQ &amp; limitations
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5 text-xs">
            <h3 className="font-semibold text-text-primary">Access</h3>
            <ul className="space-y-2 text-text-secondary">
              <li>
                <Link href="/login" className="hover:text-text-primary transition-colors">
                  Sign in
                </Link>
              </li>
              <li>
                <Link href="/signup" className="hover:text-text-primary transition-colors">
                  Create free account
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="hover:text-text-primary transition-colors">
                  Dashboard
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 border-t border-border-subtle pt-6 text-[11px] leading-relaxed text-text-muted">
          <p>
            <strong className="text-text-secondary">Important limitations:</strong> Automated
            accessibility checks detect only a subset of accessibility barriers and do not
            establish legal compliance or certification. SitePilot AI never modifies live websites
            without explicit human review and an authorised repository workflow.
          </p>
          <p className="mt-2">© {new Date().getFullYear()} SitePilot AI. Free access with conservative fair-use limits.</p>
        </div>
      </div>
    </footer>
  );
}
