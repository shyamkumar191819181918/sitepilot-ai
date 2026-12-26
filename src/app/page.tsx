import Link from 'next/link';
import {
  Accessibility,
  ArrowRight,
  CheckCircle2,
  Code2,
  Gauge,
  Lock,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { MarketingHeader } from '@/components/layout/marketing-header';
import { MarketingFooter } from '@/components/layout/marketing-footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { UrlCheckerForm } from '@/features/landing/url-checker-form';
import { SampleReportPreview } from '@/features/landing/sample-report-preview';

const workflowSteps = [
  {
    step: '01',
    title: 'Detect with real engines',
    description: 'Objective checks run through recognised web auditing sources instead of guesswork.',
  },
  {
    step: '02',
    title: 'Store supporting evidence',
    description: 'Every finding records its source engine, rule ID, and available measurement data.',
  },
  {
    step: '03',
    title: 'Explain clearly for both audiences',
    description: 'Switch seamlessly between plain-language guidance and technical developer evidence.',
  },
  {
    step: '04',
    title: 'Keep humans in control',
    description: 'Review proposed fixes and approve or reject them explicitly—never silent edits.',
  },
];

const auditCategories = [
  {
    title: 'Performance',
    icon: Gauge,
    description:
      'Core Web Vitals and lab diagnostics including LCP, CLS, TBT, render-blocking assets, and image sizing opportunities.',
  },
  {
    title: 'SEO',
    icon: SearchCheck,
    description:
      'Technical checks for titles, meta descriptions, heading structure, crawlability directives, and image attributes.',
  },
  {
    title: 'Accessibility',
    icon: Accessibility,
    description:
      'Automated checks for missing labels, image alt text, contrast issues, and semantic structure—with limitations clearly disclosed.',
  },
  {
    title: 'Best Practices',
    icon: ShieldCheck,
    description:
      'Browser-based technical standards reported honestly as measured or unavailable, without invented security grades.',
  },
];

const faqs = [
  {
    question: 'Is SitePilot AI free to use?',
    answer:
      'Yes. SitePilot AI has no subscriptions, payment gateways, or paywalls. Conservative daily fair-use limits (starting at 3 scans/day) protect service stability and are always shown clearly.',
  },
  {
    question: 'Does SitePilot AI automatically modify my website?',
    answer:
      'No. In Version 1.0, SitePilot AI produces evidence-based explanations and illustrative code examples. Approving a proposal records your decision only. Optional pull-request workflows are planned for a later release and will always require explicit human review.',
  },
  {
    question: 'Can I scan private, local, or password-protected sites?',
    answer:
      'No. Public HTTP and HTTPS URLs only. Localhost, private RFC1918 networks, link-local, metadata endpoints, and non-web schemes are strictly blocked to protect against SSRF.',
  },
  {
    question: 'Does a passing automated accessibility audit mean legal compliance?',
    answer:
      'No. Automated checks identify only a subset of accessibility barriers. Manual keyboard, screen-reader, and usability testing remain essential.',
  },
];

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <MarketingHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border-subtle bg-grid-subtle">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-blue-600/12 via-teal-500/5 to-transparent"
          />
          <div className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="max-w-3xl space-y-6">
              <Badge variant="accent">
                Free · Evidence-first website audits
              </Badge>

              <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-5xl sm:leading-[1.12]">
                Don&apos;t just find website problems.{' '}
                <span className="text-blue-400">Help fix them.</span>
              </h1>

              <p className="max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-base">
                Submit a public URL to run objective Performance, SEO, Accessibility, and Best
                Practice audits, understand what actually matters in plain language or technical
                detail, and keep human approval in front of every proposed fix.
              </p>

              <div className="pt-2">
                <UrlCheckerForm />
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  No paywall or credit card
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                  Zero automatic live edits
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-teal-400" aria-hidden="true" />
                  Simple &amp; Developer modes
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Evidence before AI
            </p>
            <h2 className="text-2xl font-bold tracking-tight text-text-primary sm:text-3xl">
              An honest improvement workflow from scan to verification
            </h2>
            <p className="text-sm text-text-secondary">
              AI interprets stored scanner evidence—it never fabricates scores, hides unavailable
              metrics, or claims a site changed without a follow-up scan.
            </p>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {workflowSteps.map((item) => (
              <Card key={item.step} className="bg-surface/80">
                <CardContent className="space-y-3 pt-5">
                  <span className="font-mono text-xs font-semibold text-blue-400">
                    {item.step}
                  </span>
                  <h3 className="text-sm font-semibold text-text-primary">{item.title}</h3>
                  <p className="text-xs leading-relaxed text-text-secondary">{item.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* Audit categories */}
        <section id="categories" className="border-y border-border-subtle bg-surface/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-400">
                Audit categories
              </p>
              <h2 className="text-2xl font-bold tracking-tight text-text-primary sm:text-3xl">
                Four core pillars, zero invented overall grades
              </h2>
              <p className="text-sm text-text-secondary">
                Category scores appear only when returned by the audit engine. Missing categories
                are shown honestly as unavailable—never zero.
              </p>
            </div>

            <div className="mt-10 grid gap-4 sm:grid-cols-2">
              {auditCategories.map(({ title, icon: Icon, description }) => (
                <Card key={title}>
                  <CardContent className="flex items-start gap-4 pt-5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-elevated text-blue-400">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
                      <p className="text-xs leading-relaxed text-text-secondary">{description}</p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive sample report preview */}
        <section id="sample-report" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mb-8 max-w-2xl space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Example report structure
            </p>
            <h2 className="text-2xl font-bold tracking-tight text-text-primary sm:text-3xl">
              Switch between Simple and Developer mode
            </h2>
            <p className="text-sm text-text-secondary">
              Both modes read the exact same normalised audit record—switching views never alters
              the underlying findings or measurements.
            </p>
          </div>

          <SampleReportPreview />
        </section>

        {/* Personas */}
        <section className="border-y border-border-subtle bg-surface/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <div className="grid gap-6 md:grid-cols-2">
              <Card>
                <CardContent className="space-y-4 pt-6">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-teal-500/30 bg-teal-500/10 text-teal-300">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-lg font-semibold text-text-primary">
                    For business &amp; site owners
                  </h3>
                  <ul className="space-y-2 text-xs leading-relaxed text-text-secondary">
                    <li>• Defaults to plain-language Simple Mode with clear priorities.</li>
                    <li>• Explains why an issue matters and who it affects.</li>
                    <li>• Provides step-by-step guidance without jargon or scare tactics.</li>
                    <li>• Never implies a problem is fixed until a new scan verifies it.</li>
                  </ul>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-4 pt-6">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
                    <Code2 className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-lg font-semibold text-text-primary">
                    For developers &amp; agencies
                  </h3>
                  <ul className="space-y-2 text-xs leading-relaxed text-text-secondary">
                    <li>• Developer Mode surfaces rule IDs, source engine, and raw evidence.</li>
                    <li>• Illustrative code examples tagged clearly for human review.</li>
                    <li>• Transparent severity and priority classification rules.</li>
                    <li>• Audit-trailed approval decisions for proposed remediations.</li>
                  </ul>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mb-8 text-center space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              FAQ &amp; Honest Limits
            </p>
            <h2 className="text-2xl font-bold tracking-tight text-text-primary sm:text-3xl">
              Clear expectations before you start
            </h2>
          </div>

          <div className="space-y-3">
            {faqs.map((faq) => (
              <Card key={faq.question}>
                <CardContent className="space-y-1.5 py-4">
                  <h3 className="text-sm font-semibold text-text-primary">{faq.question}</h3>
                  <p className="text-xs leading-relaxed text-text-secondary">{faq.answer}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="mt-12 rounded-2xl border border-blue-500/25 bg-gradient-to-br from-blue-600/12 to-surface p-8 text-center">
            <h3 className="text-xl font-bold text-text-primary">
              Ready to set up your workspace?
            </h3>
            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-text-secondary sm:text-sm">
              Create your free SitePilot AI account to prepare website projects, track fair-use
              allowances, and review upcoming scan and fix-approval stages.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link href="/signup">
                <Button size="lg">
                  Create free account
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/login">
                <Button variant="outline" size="lg">
                  Sign in
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  );
}
