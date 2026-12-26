import { AlertCircle, AlertTriangle, Info, ShieldAlert, MinusCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { Severity } from '@/types/domain';

const config: Record<
  Severity,
  { label: string; className: string; icon: React.ComponentType<{ className?: string }> }
> = {
  critical: {
    label: 'Critical',
    className: 'border-rose-500/35 bg-rose-500/12 text-rose-300',
    icon: ShieldAlert,
  },
  high: {
    label: 'High',
    className: 'border-orange-500/35 bg-orange-500/12 text-orange-300',
    icon: AlertTriangle,
  },
  medium: {
    label: 'Medium',
    className: 'border-amber-500/35 bg-amber-500/12 text-amber-300',
    icon: AlertCircle,
  },
  low: {
    label: 'Low',
    className: 'border-sky-500/35 bg-sky-500/12 text-sky-300',
    icon: MinusCircle,
  },
  informational: {
    label: 'Info',
    className: 'border-slate-500/35 bg-slate-500/12 text-slate-300',
    icon: Info,
  },
};

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const { label, className: style, icon: Icon } = config[severity];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        style,
        className
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
