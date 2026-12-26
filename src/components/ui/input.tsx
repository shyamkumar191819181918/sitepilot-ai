import * as React from 'react';
import { cn } from '@/lib/utils/cn';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: string | null;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, type = 'text', ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        aria-invalid={error ? 'true' : undefined}
        className={cn(
          'flex h-10 w-full rounded-lg border bg-canvas/80 px-3.5 text-sm text-text-primary',
          'placeholder:text-text-muted transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:border-blue-500',
          'disabled:cursor-not-allowed disabled:opacity-55',
          error ? 'border-rose-500/70 focus-visible:ring-rose-500/50' : 'border-border-subtle hover:border-border-strong',
          className
        )}
        {...props}
      />
    );
  }
);

Input.displayName = 'Input';

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn('text-xs font-medium text-text-secondary block mb-1.5', className)}
      {...props}
    />
  );
}
