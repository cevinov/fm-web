/** Formats a USD monetary amount in compact FM style (e.g. `$125.0M`, `$180K`). */
export function formatUsd(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${Math.round(abs / 1_000)}K`;
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

/** Formats a weekly wage in USD (`$180K/wk`). */
export function formatWeeklyWageUsd(amount: number): string {
  return `${formatUsd(amount)}/wk`;
}

/** Formats file sizes cleanly for checkpoint rows. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1_048_576) {
    return `${(bytes / 1_048_576).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

/** Computes days remaining between two YYYY-MM-DD dates using UTC midnight. */
export function getDaysBetweenDates(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return 0;
  }
  return Math.round((toMs - fromMs) / 86_400_000);
}

/** Formats a concise countdown label from the current save date to the next fixture date. */
export function formatFixtureCountdown(currentDate: string, fixtureDate: string): string {
  const diff = getDaysBetweenDates(currentDate, fixtureDate);
  if (diff <= 0) return 'Matchday';
  if (diff === 1) return 'Tomorrow';
  return `In ${diff}d`;
}

/** Formats a Unix timestamp or ISO timestamp for UI metadata rows. */
export function formatTimestamp(value: number | string): string {
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Returns the FM 1-20 attribute tier CSS class for an attribute value. */
export function getAttrTierClass(value: number): string {
  if (value >= 16) return 'fm-attr-elite';
  if (value >= 11) return 'fm-attr-good';
  if (value >= 6) return 'fm-attr-mid';
  return 'fm-attr-low';
}

/** Formats a season year as `2025/26`. */
export function formatSeasonLabel(seasonYear: number): string {
  return `${seasonYear}/${String(seasonYear + 1).slice(-2)}`;
}
