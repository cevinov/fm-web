export const DEFAULT_MAX_LOGIN_ATTEMPTS = 5;
export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000;

export interface RateLimitStatus {
  blocked: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Sliding-window per-IP rate limiter for failed authentication attempts.
 */
export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly attempts = new Map<string, number[]>();

  constructor(options?: {
    maxAttempts?: number;
    windowMs?: number;
    now?: () => number;
  }) {
    this.maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_LOGIN_ATTEMPTS;
    this.windowMs = options?.windowMs ?? DEFAULT_LOGIN_WINDOW_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  private pruneIp(ip: string, currentNow: number): number[] {
    const existing = this.attempts.get(ip);
    if (!existing || existing.length === 0) {
      return [];
    }
    const cutoff = currentNow - this.windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.attempts.delete(ip);
    } else if (active.length !== existing.length) {
      this.attempts.set(ip, active);
    }
    return active;
  }

  private pruneStaleIfNeeded(currentNow: number): void {
    if (this.attempts.size <= 1000) {
      return;
    }
    for (const ip of Array.from(this.attempts.keys())) {
      this.pruneIp(ip, currentNow);
    }
  }

  /** Checks whether `ip` has hit the failed-login cap within the active window. */
  isBlocked(ip: string, currentNow = this.now()): RateLimitStatus {
    const active = this.pruneIp(ip, currentNow);
    const count = active.length;
    const blocked = count >= this.maxAttempts;
    const retryAfterSeconds =
      blocked && active.length > 0
        ? Math.max(1, Math.ceil((active[0] + this.windowMs - currentNow) / 1000))
        : 0;
    return {
      blocked,
      count,
      remaining: Math.max(0, this.maxAttempts - count),
      retryAfterSeconds,
    };
  }

  /** Records a failed login attempt for `ip` and returns the updated limit status. */
  recordFailure(ip: string, currentNow = this.now()): RateLimitStatus {
    this.pruneStaleIfNeeded(currentNow);
    const active = this.pruneIp(ip, currentNow);
    const next = [...active, currentNow];
    this.attempts.set(ip, next);
    const count = next.length;
    const blocked = count >= this.maxAttempts;
    const retryAfterSeconds =
      blocked && next.length > 0
        ? Math.max(1, Math.ceil((next[0] + this.windowMs - currentNow) / 1000))
        : 0;
    return {
      blocked,
      count,
      remaining: Math.max(0, this.maxAttempts - count),
      retryAfterSeconds,
    };
  }

  /** Clears recorded failures for `ip` after a successful login. */
  reset(ip: string): void {
    this.attempts.delete(ip);
  }
}
