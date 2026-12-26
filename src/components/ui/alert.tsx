import * as React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

type AlertVariant = 'info' | 'warning' | 'error' | 'success';

const styles: Record<AlertVariant, { container: string; icon: React.ComponentType<{ className?: string }> }> = {
  info: {
    container: 'border-blue-500/30 bg-blue-500/10 text-blue-100',
    icon: Info,
  },
  warning: {
    container: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
    icon: AlertTriangle,
  },
  error: {
    container: 'border-rose-500/35 bg-rose-500/10 text-rose-100',
    icon: XCircle,
  },
  success: {
    container: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100',
    icon: CheckCircle2,
  },
};

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
  title?: string;
}

export function Alert({
  variant = 'info',
  title,
  className,
  children,
  ...props
}: AlertProps) {
  const { container, icon: Icon } = styles[variant];
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-xs leading-relaxed', container, className)}
      {...props}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-semibold text-text-primary">{title}</p>}
        <div className="text-current/90">{children}</div>
      </div>
    </div>
  );
}
