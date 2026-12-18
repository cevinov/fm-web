import { X } from 'lucide-react';

export interface StatusBannerProps {
  kind: 'info' | 'success' | 'warning' | 'error';
  text: string;
  onDismiss?: () => void;
}

const BANNER_STYLES: Record<StatusBannerProps['kind'], string> = {
  error: 'border-rose-500/40 bg-rose-950/40 text-rose-200',
  warning: 'border-amber-500/40 bg-amber-950/40 text-amber-200',
  success: 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200',
  info: 'border-sky-500/40 bg-sky-950/40 text-sky-200',
};

/** Displays a dismissible inline status alert across the Save Manager and main shell. */
export function StatusBanner({ kind, text, onDismiss }: StatusBannerProps) {
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs ${BANNER_STYLES[kind]}`}
    >
      <span>{text}</span>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onDismiss}
          className="rounded p-0.5 hover:bg-white/10"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
