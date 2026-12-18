interface ClubBadgeProps {
  name: string;
  shortName?: string;
  primaryColor: string;
  secondaryColor?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-6 w-6 text-[9px] rounded',
  md: 'h-9 w-9 text-[11px] rounded-md',
  lg: 'h-12 w-12 text-xs rounded-lg',
};

function isLightHex(hex: string): boolean {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return false;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.72;
}

/** Displays a compact split-color club crest badge with high-contrast abbreviation. */
export function ClubBadge({
  name,
  shortName,
  primaryColor,
  secondaryColor = '#ffffff',
  size = 'md',
}: ClubBadgeProps) {
  const abbr = (shortName || name.slice(0, 3)).toUpperCase().slice(0, 3);
  const textColor = isLightHex(primaryColor) ? '#090c12' : '#f8fafc';

  return (
    <span
      title={name}
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/20 font-bold tracking-tight shadow-sm select-none ${SIZE_CLASSES[size]}`}
      style={{
        backgroundColor: primaryColor,
        color: textColor,
      }}
    >
      <span
        className="absolute inset-y-0 right-0 w-1.5 opacity-90"
        style={{ backgroundColor: secondaryColor }}
      />
      <span className="relative z-10 pr-0.5 fm-display">{abbr}</span>
    </span>
  );
}
