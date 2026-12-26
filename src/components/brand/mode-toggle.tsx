'use client';

import { Code2, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { InterfaceMode } from '@/types/domain';

export function ModeToggle({
  mode,
  onChange,
  className,
}: {
  mode: InterfaceMode;
  onChange: (next: InterfaceMode) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Interface detail mode"
      className={cn(
        'inline-flex items-center rounded-lg border border-border-subtle bg-canvas/90 p-0.5',
        className
      )}
    >
      <button
        type="button"
        aria-pressed={mode === 'simple'}
        onClick={() => onChange('simple')}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
          mode === 'simple'
            ? 'bg-surface-elevated text-text-primary shadow-sm'
            : 'text-text-secondary hover:text-text-primary'
        )}
      >
        <Sparkles className="h-3.5 w-3.5 text-teal-400" />
        Simple
      </button>
      <button
        type="button"
        aria-pressed={mode === 'developer'}
        onClick={() => onChange('developer')}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
          mode === 'developer'
            ? 'bg-surface-elevated text-text-primary shadow-sm'
            : 'text-text-secondary hover:text-text-primary'
        )}
      >
        <Code2 className="h-3.5 w-3.5 text-blue-400" />
        Developer
      </button>
    </div>
  );
}
