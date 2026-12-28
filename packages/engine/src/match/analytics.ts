import type { MatchEvent, MatchReport, MatchSide } from '../types/match.js';
import type {
  HeatGridCell,
  MatchAnalyticsSummary,
  MatchShotOutcome,
  MatchShotPoint,
  ShotZoneBreakdown,
} from '../types/m5.js';

const PITCH_LENGTH = 105;
const PITCH_WIDTH = 68;
const HEAT_COLS = 6;
const HEAT_ROWS = 4;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function hashString32(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function hashUnit(seedKey: string): number {
  return (hashString32(seedKey) % 100_000) / 100_000;
}

function synthesizeShotCoords(
  side: MatchSide,
  xg: number,
  isPenalty: boolean,
  seedKey: string,
): { x: number; y: number } {
  if (isPenalty) {
    return {
      x: side === 'home' ? round1(PITCH_LENGTH - 11) : 11,
      y: 34,
    };
  }

  const u1 = hashUnit(`${seedKey}:dist`);
  const u2 = hashUnit(`${seedKey}:lat`);

  // Map xG realistically to distance from attacking goal line
  let distFromGoal: number;
  if (xg >= 0.35) {
    distFromGoal = 4.5 + u1 * 6.5; // Six-yard & close-range box
  } else if (xg >= 0.14) {
    distFromGoal = 8.5 + u1 * 8.0; // Inside penalty area
  } else if (xg >= 0.06) {
    distFromGoal = 13.0 + u1 * 9.5; // Edge of box / wide box
  } else {
    distFromGoal = 19.5 + u1 * 12.0; // Long-range strike
  }

  const spreadY = distFromGoal <= 8 ? 11 : distFromGoal <= 16.5 ? 24 : 32;
  const y = clamp(34 + (u2 - 0.5) * spreadY, 6, PITCH_WIDTH - 6);
  const x =
    side === 'home'
      ? clamp(PITCH_LENGTH - distFromGoal, 62, PITCH_LENGTH - 2)
      : clamp(distFromGoal, 2, 43);

  return { x: round1(x), y: round1(y) };
}

function classifyShotZone(
  side: MatchSide,
  x: number,
  y: number,
): 'sixYard' | 'penaltyBox' | 'outsideBox' {
  const distFromGoalLine = side === 'home' ? PITCH_LENGTH - x : x;
  const lateralFromCenter = Math.abs(y - PITCH_WIDTH / 2);

  if (distFromGoalLine <= 5.5 && lateralFromCenter <= 9.16) {
    return 'sixYard';
  }
  if (distFromGoalLine <= 16.5 && lateralFromCenter <= 20.16) {
    return 'penaltyBox';
  }
  return 'outsideBox';
}

function addZoneBreakdown(target: ShotZoneBreakdown, zone: keyof ShotZoneBreakdown): void {
  target[zone] += 1;
}

/**
 * Pure deterministic extractor producing a complete MatchAnalyticsSummary from a MatchReport:
 * - `shots`: structured shot/xG map points with pitch coordinates (`0..105`, `0..68`) and outcomes
 * - `heatGrid`: 6x4 territorial pressure grid normalized to `0..1` for home, away, and total
 * - `summary`: avg xG/shot, big-chance conversion %, and shot zone breakdown
 */
export function buildMatchAnalytics(report: MatchReport): MatchAnalyticsSummary {
  const events = report.events ?? [];
  const shots: MatchShotPoint[] = [];

  // Track recent PENALTY_AWARDED and SHOT_ON_TARGET events to consolidate live-engine shot pairs
  const penaltyAwardedMinutes = new Map<MatchSide, number[]>();
  for (const ev of events) {
    if (ev.type === 'PENALTY_AWARDED' && (ev.side === 'home' || ev.side === 'away')) {
      const list = penaltyAwardedMinutes.get(ev.side) ?? [];
      list.push(ev.minute);
      penaltyAwardedMinutes.set(ev.side, list);
    }
  }

  const isNearPenalty = (side: MatchSide, minute: number, text: string): boolean => {
    if (/penalty/i.test(text)) return true;
    const mins = penaltyAwardedMinutes.get(side) ?? [];
    return mins.some((m) => Math.abs(m - minute) <= 1);
  };

  // Identify SHOT_ON_TARGET events that immediately precede a GOAL/SAVE/WOODWORK so we inherit
  // the true strike location (x, y) without double-counting the shot.
  const consumedShotOnTargetIdx = new Set<number>();
  const strikeCoordsByOutcomeIdx = new Map<number, { x: number; y: number }>();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type !== 'SHOT_ON_TARGET' || (ev.side !== 'home' && ev.side !== 'away')) continue;
    for (let j = i + 1; j < events.length && j <= i + 6; j++) {
      const next = events[j];
      if (Math.abs(next.minute - ev.minute) > 1) break;
      const outcomeAttackSide: MatchSide | null =
        next.type === 'SAVE'
          ? next.side === 'home'
            ? 'away'
            : next.side === 'away'
              ? 'home'
              : null
          : next.type === 'GOAL' || next.type === 'WOODWORK' || next.type === 'OWN_GOAL'
            ? next.side === 'home' || next.side === 'away'
              ? next.side
              : null
            : null;
      if (outcomeAttackSide === ev.side) {
        consumedShotOnTargetIdx.add(i);
        if (typeof ev.x === 'number' && typeof ev.y === 'number') {
          strikeCoordsByOutcomeIdx.set(j, { x: ev.x, y: ev.y });
        }
        break;
      }
    }
  }

  for (let i = 0; i < events.length; i++) {
    if (consumedShotOnTargetIdx.has(i)) continue;
    const ev: MatchEvent = events[i];

    let side: MatchSide | null = null;
    let outcome: MatchShotOutcome | null = null;
    let shooterId: string | undefined = ev.playerId;

    if (ev.type === 'GOAL' || ev.type === 'OWN_GOAL') {
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side;
        outcome = 'GOAL';
      }
    } else if (ev.type === 'SAVE') {
      // SAVE event carries defending goalkeeper's side -> flip to shooting side
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side === 'home' ? 'away' : 'home';
        outcome = 'SAVED';
        shooterId = ev.secondaryPlayerId ?? ev.playerId;
      }
    } else if (ev.type === 'WOODWORK') {
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side;
        outcome = 'WOODWORK';
      }
    } else if (ev.type === 'SHOT_OFF_TARGET') {
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side;
        outcome = 'OFF_TARGET';
      }
    } else if (ev.type === 'SHOT_ON_TARGET') {
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side;
        outcome = 'SAVED';
      }
    } else if (ev.type === 'PENALTY_MISSED') {
      if (ev.side === 'home' || ev.side === 'away') {
        side = ev.side;
        outcome = 'PENALTY_MISSED';
      }
    }

    if (!side || !outcome) continue;

    const isPenalty =
      ev.type === 'PENALTY_MISSED' || isNearPenalty(side, ev.minute, ev.text ?? '');
    const xg = round2(clamp(typeof ev.xg === 'number' && ev.xg > 0 ? ev.xg : isPenalty ? 0.77 : 0.09, 0.01, 0.99));

    const inherited = strikeCoordsByOutcomeIdx.get(i);
    let x: number;
    let y: number;
    if (inherited) {
      x = clamp(round1(inherited.x), 0, PITCH_LENGTH);
      y = clamp(round1(inherited.y), 0, PITCH_WIDTH);
    } else if (typeof ev.x === 'number' && typeof ev.y === 'number' && ev.type !== 'SAVE') {
      x = clamp(round1(ev.x), 0, PITCH_LENGTH);
      y = clamp(round1(ev.y), 0, PITCH_WIDTH);
    } else {
      const synth = synthesizeShotCoords(side, xg, isPenalty, `${report.fixtureId}:${ev.id}:${i}`);
      x = synth.x;
      y = synth.y;
    }

    shots.push({
      id: ev.id,
      minute: ev.minute,
      side,
      playerId: shooterId,
      x,
      y,
      xg,
      outcome,
      isPenalty,
      text: ev.text,
    });
  }

  // Build 6x4 territorial heat grid (columns 0..5 along length, rows 0..3 across width)
  const homeRaw = Array.from({ length: HEAT_ROWS }, () => new Array<number>(HEAT_COLS).fill(0));
  const awayRaw = Array.from({ length: HEAT_ROWS }, () => new Array<number>(HEAT_COLS).fill(0));

  const addHeatPoint = (
    grid: number[][],
    x: number,
    y: number,
    weight: number,
  ): void => {
    const col = Math.min(HEAT_COLS - 1, Math.max(0, Math.floor((x / PITCH_LENGTH) * HEAT_COLS)));
    const row = Math.min(HEAT_ROWS - 1, Math.max(0, Math.floor((y / PITCH_WIDTH) * HEAT_ROWS)));
    grid[row][col] += weight;
    // Slight Gaussian-like spillover to adjacent cells for smooth visual gradients
    const spill = weight * 0.25;
    if (col > 0) grid[row][col - 1] += spill;
    if (col < HEAT_COLS - 1) grid[row][col + 1] += spill;
    if (row > 0) grid[row - 1][col] += spill;
    if (row < HEAT_ROWS - 1) grid[row + 1][col] += spill;
  };

  // 1. Seed baseline territorial presence from team possession & passes so heat map is never empty
  const homePossRatio = clamp((report.stats.home.possession ?? 50) / 100, 0.2, 0.8);
  const awayPossRatio = 1 - homePossRatio;
  for (let row = 0; row < HEAT_ROWS; row++) {
    const centerBias = row === 1 || row === 2 ? 1.18 : 0.84;
    for (let col = 0; col < HEAT_COLS; col++) {
      // Home builds left -> right (strongest in middle & attacking third proportional to possession)
      const homeColWeight =
        col === 0 ? 0.35 : col === 1 ? 0.65 : col === 2 ? 0.95 : col === 3 ? 1.05 : col === 4 ? 0.85 : 0.55;
      const awayColWeight =
        col === 5 ? 0.35 : col === 4 ? 0.65 : col === 3 ? 0.95 : col === 2 ? 1.05 : col === 1 ? 0.85 : 0.55;
      homeRaw[row][col] += homePossRatio * homeColWeight * centerBias * 2.0;
      awayRaw[row][col] += awayPossRatio * awayColWeight * centerBias * 2.0;
    }
  }

  // 2. Accumulate all shot locations
  for (const s of shots) {
    const grid = s.side === 'home' ? homeRaw : awayRaw;
    addHeatPoint(grid, s.x, s.y, 1.4 + s.xg * 2.4);
  }

  // 3. Accumulate non-shot match events (corners, fouls, cards, offsides, free kicks)
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.side !== 'home' && ev.side !== 'away') continue;
    if (
      ev.type === 'CORNER' ||
      ev.type === 'FREE_KICK' ||
      ev.type === 'OFFSIDE' ||
      ev.type === 'FOUL' ||
      ev.type === 'YELLOW_CARD'
    ) {
      const grid = ev.side === 'home' ? homeRaw : awayRaw;
      let ex = ev.x;
      let ey = ev.y;
      if (typeof ex !== 'number' || typeof ey !== 'number') {
        const u = hashUnit(`${report.fixtureId}:ev:${i}`);
        if (ev.type === 'CORNER') {
          ex = ev.side === 'home' ? PITCH_LENGTH - 2 : 2;
          ey = u < 0.5 ? 3 : PITCH_WIDTH - 3;
        } else if (ev.type === 'OFFSIDE') {
          ex = ev.side === 'home' ? 84 : 21;
          ey = 12 + u * 44;
        } else {
          ex = ev.side === 'home' ? 35 + u * 50 : 20 + u * 50;
          ey = 8 + hashUnit(`${report.fixtureId}:evy:${i}`) * 52;
        }
      }
      addHeatPoint(grid, ex, ey, ev.type === 'CORNER' ? 0.9 : 0.65);
    }
  }

  let maxHome = 0;
  let maxAway = 0;
  let maxTotal = 0;
  for (let row = 0; row < HEAT_ROWS; row++) {
    for (let col = 0; col < HEAT_COLS; col++) {
      if (homeRaw[row][col] > maxHome) maxHome = homeRaw[row][col];
      if (awayRaw[row][col] > maxAway) maxAway = awayRaw[row][col];
      const tot = homeRaw[row][col] + awayRaw[row][col];
      if (tot > maxTotal) maxTotal = tot;
    }
  }

  const heatGrid: HeatGridCell[] = [];
  for (let row = 0; row < HEAT_ROWS; row++) {
    for (let col = 0; col < HEAT_COLS; col++) {
      const hVal = homeRaw[row][col];
      const aVal = awayRaw[row][col];
      heatGrid.push({
        col,
        row,
        homeIntensity: maxHome > 0 ? round2(clamp(hVal / maxHome, 0, 1)) : 0,
        awayIntensity: maxAway > 0 ? round2(clamp(aVal / maxAway, 0, 1)) : 0,
        totalIntensity: maxTotal > 0 ? round2(clamp((hVal + aVal) / maxTotal, 0, 1)) : 0,
      });
    }
  }

  // Summary metrics
  const homeShots = shots.filter((s) => s.side === 'home');
  const awayShots = shots.filter((s) => s.side === 'away');

  const homeTotalXg =
    homeShots.length > 0
      ? homeShots.reduce((acc, s) => acc + s.xg, 0)
      : report.stats.home.xg;
  const awayTotalXg =
    awayShots.length > 0
      ? awayShots.reduce((acc, s) => acc + s.xg, 0)
      : report.stats.away.xg;

  const homeShotCount = Math.max(homeShots.length, report.stats.home.shots);
  const awayShotCount = Math.max(awayShots.length, report.stats.away.shots);

  const homeAvgXgPerShot = homeShotCount > 0 ? round2(homeTotalXg / homeShotCount) : 0;
  const awayAvgXgPerShot = awayShotCount > 0 ? round2(awayTotalXg / awayShotCount) : 0;

  const homeBigChances = Math.max(
    report.stats.home.bigChances,
    homeShots.filter((s) => s.xg >= 0.24).length,
  );
  const awayBigChances = Math.max(
    report.stats.away.bigChances,
    awayShots.filter((s) => s.xg >= 0.24).length,
  );

  const homeBigGoals = homeShots.filter((s) => s.outcome === 'GOAL' && s.xg >= 0.24).length;
  const awayBigGoals = awayShots.filter((s) => s.outcome === 'GOAL' && s.xg >= 0.24).length;

  const homeBigChanceConversionPct =
    homeBigChances > 0
      ? round1(clamp((Math.min(homeBigChances, Math.max(homeBigGoals, Math.min(report.homeGoals, homeBigChances))) / homeBigChances) * 100, 0, 100))
      : 0;
  const awayBigChanceConversionPct =
    awayBigChances > 0
      ? round1(clamp((Math.min(awayBigChances, Math.max(awayBigGoals, Math.min(report.awayGoals, awayBigChances))) / awayBigChances) * 100, 0, 100))
      : 0;

  const homeShotsByZone: ShotZoneBreakdown = { sixYard: 0, penaltyBox: 0, outsideBox: 0 };
  const awayShotsByZone: ShotZoneBreakdown = { sixYard: 0, penaltyBox: 0, outsideBox: 0 };

  for (const s of homeShots) {
    addZoneBreakdown(homeShotsByZone, classifyShotZone('home', s.x, s.y));
  }
  for (const s of awayShots) {
    addZoneBreakdown(awayShotsByZone, classifyShotZone('away', s.x, s.y));
  }

  return {
    fixtureId: report.fixtureId,
    homeClubId: report.homeClubId,
    awayClubId: report.awayClubId,
    shots,
    heatGrid,
    summary: {
      homeAvgXgPerShot,
      awayAvgXgPerShot,
      homeBigChanceConversionPct,
      awayBigChanceConversionPct,
      homeShotsByZone,
      awayShotsByZone,
    },
  };
}
