import { useState, type ReactNode } from 'react';
import { AlertTriangle, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n';
import { Tooltip } from './tooltip';

type Tone = 'danger' | 'warning' | 'info';

const TONES: Record<Tone, { box: string; icon: typeof Info }> = {
  danger: { box: 'border-danger/30 bg-danger/[0.07] text-danger', icon: XCircle },
  warning: { box: 'border-warning/30 bg-warning/[0.07] text-warning', icon: AlertTriangle },
  info: { box: 'border-info/30 bg-info/[0.07] text-info', icon: Info },
};

interface AlertProps {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

export function Alert({ tone = 'danger', title, children, onDismiss, className }: AlertProps) {
  const { box, icon: Icon } = TONES[tone];
  return (
    <div role="alert" className={cn('flex items-start gap-3 rounded-lg border px-3.5 py-3 text-sm', box, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="break-words text-foreground/80">{children}</div>}
      </div>
      {onDismiss && <DismissButton onClick={onDismiss} />}
    </div>
  );
}

/** Kleines X einer Karte: blendet sie aus (Tooltip + Beschriftung aus ui.dismiss) */
export function DismissButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Tooltip content={t('ui.dismiss.hint')} className="-m-1">
      <button
        type="button"
        onClick={onClick}
        className="pointer-events-auto rounded p-1 opacity-70 transition hover:bg-foreground/5 hover:opacity-100"
        aria-label={t('ui.dismiss')}
        data-testid="notice-dismiss"
      >
        <X className="size-3.5" />
      </button>
    </Tooltip>
  );
}

/**
 * Alert mit X, der sich selbst ausblendet. `dismissKey` benennt den Inhalt: ändert er sich (neue Fehlermeldung, andere Lücken),
 * erscheint die Karte wieder; verschwindet die Bedingung und kommt zurück, ist die Karte ebenfalls wieder da (neu eingehängt).
 */
export function DismissibleAlert({ dismissKey = '', ...props }: Omit<AlertProps, 'onDismiss'> & { dismissKey?: string }) {
  const [gone, setGone] = useState<string | null>(null);
  if (gone === dismissKey) return null;
  return <Alert {...props} onDismiss={() => setGone(dismissKey)} />;
}
