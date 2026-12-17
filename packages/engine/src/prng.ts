/**
 * Seeded deterministic pseudo-random number generator interface (Mulberry32).
 * All engine randomness must flow through this interface to keep simulations reproducible.
 */
export interface SeededRng {
  /** Returns a uniform float in [0, 1). */
  next(): number;
  /** Returns a uniform integer inclusively in [min, max]. */
  int(min: number, max: number): number;
  /** Returns a uniform float in [min, max). */
  float(min: number, max: number): number;
  /** Returns a normally distributed sample via Box-Muller transform. */
  gaussian(mean: number, stdDev: number): number;
  /** Picks a single uniformly random element from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
  /** Returns a deterministically shuffled copy of the input array without mutating it. */
  shuffle<T>(items: readonly T[]): T[];
  /** Derives an independent child RNG stream from current state and an integer salt. */
  fork(salt: number): SeededRng;
}

function mixSeed(a: number, b: number): number {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Creates a deterministic Mulberry32 PRNG seeded by `seed`.
 */
export function createRng(seed: number): SeededRng {
  let state = Number.isFinite(seed) ? mixSeed(seed | 0, 0x6d2b79f5) : 0x6d2b79f5;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      throw new RangeError(`Invalid integer range [${min}, ${max}]`);
    }
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  const float = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
      throw new RangeError(`Invalid float range [${min}, ${max}]`);
    }
    return min + next() * (max - min);
  };

  const gaussian = (mean: number, stdDev: number): number => {
    const u1 = Math.max(1e-12, next());
    const u2 = next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + stdDev * z;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    return items[Math.floor(next() * items.length)];
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  };

  const fork = (salt: number): SeededRng => createRng(mixSeed(state, salt));

  return { next, int, float, gaussian, pick, shuffle, fork };
}

/**
 * Normalizes a numeric attribute onto Football Manager's 1..20 integer scale.
 * Non-finite inputs (NaN, Infinity, -Infinity) map safely to baseline 10.
 */
export function clampAttr(n: number): number {
  if (!Number.isFinite(n)) {
    return 10;
  }
  return Math.max(1, Math.min(20, Math.round(n)));
}
