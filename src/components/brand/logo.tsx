import Link from 'next/link';
import { cn } from '@/lib/utils/cn';

export function Logo({
  href = '/',
  className,
  showTagline = false,
}: {
  href?: string | null;
  className?: string;
  showTagline?: boolean;
}) {
  const content = (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-400/35 bg-gradient-to-br from-blue-500/25 to-teal-500/20 text-blue-300 shadow-inner"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1">
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" strokeLinejoin="round" />
          <path d="M8.5 12.5l2.5 2.5 4.5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="flex flex-col">
        <span className="text-sm font-semibold tracking-tight text-text-primary leading-none">
          SitePilot <span className="text-blue-400">AI</span>
        </span>
        {showTagline && (
          <span className="mt-1 text-[11px] text-text-muted leading-none">
            Evidence-based website guidance
          </span>
        )}
      </span>
    </span>
  );

  if (!href) return content;
  return (
    <Link href={href} className="inline-flex items-center rounded-md focus-visible:outline-offset-4">
      {content}
    </Link>
  );
}
