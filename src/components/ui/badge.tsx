import * as React from 'react';
import { cn } from '@/lib/utils/cn';

type BadgeVariant = 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'outline';

const badgeStyles: Record<BadgeVariant, string> = {
  default: 'bg-surface-elevated text-text-secondary border-border-subtle',
  accent: 'bg-blue-500/12 text-blue-300 border-blue-500/30',
  success: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  warning: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  danger: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
  outline: 'bg-transparent text-text-secondary border-border-strong',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide',
        badgeStyles[variant],
        className
      )}
      {...props}
    />
  );
}
