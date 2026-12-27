'use client';

import { useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { InfoHint, Tooltip, type HintContent } from './tooltip';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  /** Pflicht (hooks/RULES.md §5): erklärt, was das Häkchen bewirkt (i18n-Key `<label-key>.hint`). */
  hint: HintContent;
  disabled?: boolean;
  className?: string;
  /** Yalnız kutu (liste satırı): `label` erişilebilir ad olur, ipucu kutunun üstünde açılır. */
  bare?: boolean;
}

export function Checkbox({ checked, onChange, label, hint, disabled, className, bare = false }: CheckboxProps) {
  const id = useId();
  const box = (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={bare && typeof label === 'string' ? label : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'inline-flex size-[18px] shrink-0 items-center justify-center rounded border transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        checked ? 'border-foreground bg-foreground text-background' : 'border-muted-foreground bg-transparent',
      )}
    >
      {checked && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}
    </button>
  );
  if (bare) return <Tooltip content={hint} className={className}>{box}</Tooltip>;
  return (
    <label
      htmlFor={id}
      className={cn('inline-flex cursor-pointer select-none items-center gap-3', disabled && 'cursor-not-allowed opacity-50', className)}
    >
      {box}
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 text-sm text-foreground">{label}</span>
        <InfoHint hint={hint} />
      </span>
    </label>
  );
}
