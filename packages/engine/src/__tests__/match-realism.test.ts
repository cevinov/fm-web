import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_CONFIG,
  LiveMatchSession,
  createDefaultTactic,
  createRng,
  generateStarterWorld,
  resolveBackgroundMatch,
} from '../index.js';
import type { Club, Player } from '../types/domain.js';
import type { Tactic } from '../types/tactics.js';

function setupEngT1() {
  const world = generateStarterWorld(2026);
  const clubs = world.clubs
    .filter((c) => c.leagueId === 'league-eng-t1')
    .sort((a, b) => b.reputation - a.reputation);
  const squads = new Map<string, Player[]>();
  const tactics = new Map<string, Tactic>();
  for (const c of clubs) {
    const sq = world.players.filter((p) => p.clubId === c.id && p.squadTier !== 'U21');
    squads.set(c.id, sq);
    tactics.set(c.id, createDefaultTactic(c.id, sq, '4-2-3-1'));
  }
  return { clubs, squads, tactics };
}

function cloneTactic(t: Tactic): Tactic {
  return {
    ...t,
    instructions: { ...t.instructions },
    slots: t.slots.map((s) => ({ ...s, instructions: s.instructions ? { ...s.instructions } : undefined })),
    benchIds: [...t.benchIds],
  };
}

describe('Match Engine Realism & Calibration', () => {
  it('exposes a complete data-driven DEFAULT_MATCH_CONFIG', () => {
    expect(DEFAULT_MATCH_CONFIG.physics.groundDragRate).toBeGreaterThan(0);
    expect(DEFAULT_MATCH_CONFIG.live.tempoCooldownBase).toBeGreaterThan(10);
    expect(DEFAULT_MATCH_CONFIG.resolver.basePassPrecision).toBeGreaterThan(0.6);
    expect(DEFAULT_MATCH_CONFIG.resolver.baseOpenPlayCornerProbPerMin).toBeGreaterThan(0);
  });

  it('calibrates background AI resolver to realistic Premier League distributions (N=160)', () => {
    const { clubs, squads, tactics } = setupEngT1();
    const rng = createRng(42);
    let goals = 0;
    let shots = 0;
    let sot = 0;
    let xg = 0;
    let passesAtt = 0;
    let passesCmp = 0;
    let corners = 0;
    let fouls = 0;
    let yellowCards = 0;
    let offsides = 0;
    let stoppageEvents = 0;
    let homePoss = 0;
    const n = 160;

    for (let i = 0; i < n; i++) {
      const hi = rng.int(0, clubs.length - 1);
      let ai = rng.int(0, clubs.length - 1);
      if (ai === hi) ai = (ai + 1) % clubs.length;
      const hc = clubs[hi];
      const ac = clubs[ai];
      const rep = resolveBackgroundMatch({
        fixtureId: `cal-bg-${i}`,
        seed: 9000 + i,
        homeClub: hc,
        awayClub: ac,
        homeSquad: squads.get(hc.id)!,
        awaySquad: squads.get(ac.id)!,
        homeTactic: tactics.get(hc.id)!,
        awayTactic: tactics.get(ac.id)!,
      });

      goals += rep.homeGoals + rep.awayGoals;
      shots += rep.stats.home.shots + rep.stats.away.shots;
      sot += rep.stats.home.shotsOnTarget + rep.stats.away.shotsOnTarget;
      xg += rep.stats.home.xg + rep.stats.away.xg;
      passesAtt += rep.stats.home.passesAttempted + rep.stats.away.passesAttempted;
      passesCmp += rep.stats.home.passesCompleted + rep.stats.away.passesCompleted;
      corners += rep.stats.home.corners + rep.stats.away.corners;
      fouls += rep.stats.home.fouls + rep.stats.away.fouls;
      yellowCards += rep.stats.home.yellowCards + rep.stats.away.yellowCards;
      offsides += rep.stats.home.offsides + rep.stats.away.offsides;
      homePoss += rep.stats.home.possession;
      if (rep.events.some((e) => (e.addedTime ?? 0) > 0)) stoppageEvents++;
    }

    const avgGoals = goals / n;
    const avgXg = xg / n;
    expect(avgGoals).toBeGreaterThanOrEqual(2.3);
    expect(avgGoals).toBeLessThanOrEqual(3.2);
    expect(Math.abs(avgGoals - avgXg) / avgXg).toBeLessThanOrEqual(0.2);
    expect(shots / n).toBeGreaterThanOrEqual(19.0);
    expect(shots / n).toBeLessThanOrEqual(28.0);
    expect(sot / n).toBeGreaterThanOrEqual(7.0);
    expect(passesCmp / passesAtt).toBeGreaterThanOrEqual(0.77);
    expect(passesCmp / passesAtt).toBeLessThanOrEqual(0.86);
    expect(homePoss / n).toBeGreaterThanOrEqual(48.0);
    expect(homePoss / n).toBeLessThanOrEqual(56.0);
    expect(corners / n).toBeGreaterThanOrEqual(8.0);
    expect(corners / n).toBeLessThanOrEqual(13.5);
    expect(fouls / n).toBeGreaterThanOrEqual(18.0);
    expect(fouls / n).toBeLessThanOrEqual(26.0);
    expect(yellowCards / n).toBeGreaterThanOrEqual(2.8);
    expect(yellowCards / n).toBeLessThanOrEqual(5.0);
    expect(offsides / n).toBeGreaterThanOrEqual(2.0);
    expect(offsides / n).toBeLessThanOrEqual(5.0);
    expect(stoppageEvents).toBeGreaterThan(n * 0.9);
  });

  it('calibrates live 10Hz engine and preserves spatial/physics invariants', () => {
    const { clubs, squads, tactics } = setupEngT1();
    const rng = createRng(77);
    const n = 16;

    let goals = 0;
    let shots = 0;
    let xg = 0;
    let passesAtt = 0;
    let passesCmp = 0;
    let fouls = 0;
    let corners = 0;
    let spreadSum = 0;
    let spreadSamples = 0;
    let maxPressersNearBall = 0;
    let gkSamples = 0;
    let gkInBox = 0;
    let ballNan = 0;
    let ballFarOob = 0;

    const formations = ['4-2-3-1', '4-3-3', '4-4-2'] as const;
    for (let i = 0; i < n; i++) {
      const hi = rng.int(0, clubs.length - 1);
      let ai = rng.int(0, clubs.length - 1);
      if (ai === hi) ai = (ai + 1) % clubs.length;
      const hc = clubs[hi];
      const ac = clubs[ai];
      const hf = formations[i % formations.length];
      const af = formations[(i + 1) % formations.length];
      const sess = new LiveMatchSession({
        fixtureId: `cal-live-${i}`,
        seed: 3100 + i,
        homeClub: hc,
        awayClub: ac,
        homeSquad: squads.get(hc.id)!,
        awaySquad: squads.get(ac.id)!,
        homeTactic: createDefaultTactic(hc.id, squads.get(hc.id)!, hf),
        awayTactic: createDefaultTactic(ac.id, squads.get(ac.id)!, af),
      });

      if (i < 4) {
        let phase = 'PRE_MATCH';
        let ticks = 0;
        while (phase !== 'FULL_TIME') {
          const f = sess.stepTick();
          phase = f.phase;
          ticks++;
          if (!Number.isFinite(f.ball.x) || !Number.isFinite(f.ball.y) || !Number.isFinite(f.ball.z)) {
            ballNan++;
          }
          if (f.ball.x < -2 || f.ball.x > 107 || f.ball.y < -2 || f.ball.y > 70) {
            ballFarOob++;
          }
          if (ticks % 60 === 0 && phase !== 'HALF_TIME' && phase !== 'FULL_TIME') {
            spreadSamples++;
            const out = f.players.filter(
              (p) => p.clubSide === 'home' && p.role !== 'SWEEPER_KEEPER',
            );
            if (out.length >= 2) {
              let pairSum = 0;
              let pairs = 0;
              for (let a = 0; a < out.length; a++) {
                for (let b = a + 1; b < out.length; b++) {
                  pairSum += Math.hypot(out[a].x - out[b].x, out[a].y - out[b].y);
                  pairs++;
                }
              }
              spreadSum += pairSum / pairs;
            }
            const isCornerBoxCrowd =
              (f.ball.x <= 12 || f.ball.x >= 93) && Math.abs(f.ball.y - 34) <= 18;
            if (!isCornerBoxCrowd) {
              const hNear = f.players.filter(
                (p) => p.clubSide === 'home' && Math.hypot(p.x - f.ball.x, p.y - f.ball.y) < 4.0,
              ).length;
              const aNear = f.players.filter(
                (p) => p.clubSide === 'away' && Math.hypot(p.x - f.ball.x, p.y - f.ball.y) < 4.0,
              ).length;
              maxPressersNearBall = Math.max(maxPressersNearBall, hNear, aNear);
            }
            for (const p of f.players) {
              if (p.role === 'SWEEPER_KEEPER') {
                gkSamples++;
                if ((p.clubSide === 'home' && p.x <= 18.5) || (p.clubSide === 'away' && p.x >= 86.5)) {
                  gkInBox++;
                }
              }
            }
          }
        }
      } else {
        sess.runToFullTime();
      }

      const rep = sess.getReport()!;
      goals += rep.homeGoals + rep.awayGoals;
      shots += rep.stats.home.shots + rep.stats.away.shots;
      xg += rep.stats.home.xg + rep.stats.away.xg;
      passesAtt += rep.stats.home.passesAttempted + rep.stats.away.passesAttempted;
      passesCmp += rep.stats.home.passesCompleted + rep.stats.away.passesCompleted;
      fouls += rep.stats.home.fouls + rep.stats.away.fouls;
      corners += rep.stats.home.corners + rep.stats.away.corners;
    }

    expect(ballNan).toBe(0);
    expect(ballFarOob).toBe(0);
    expect(spreadSum / Math.max(1, spreadSamples)).toBeGreaterThanOrEqual(12.0);
    expect(maxPressersNearBall).toBeLessThanOrEqual(4);
    expect(gkInBox / Math.max(1, gkSamples)).toBeGreaterThan(0.98);

    expect(goals / n).toBeGreaterThanOrEqual(1.6);
    expect(goals / n).toBeLessThanOrEqual(4.2);
    expect(shots / n).toBeGreaterThanOrEqual(14.0);
    expect(shots / n).toBeLessThanOrEqual(34.0);
    expect(xg / n).toBeGreaterThanOrEqual(1.6);
    expect(passesCmp / passesAtt).toBeGreaterThanOrEqual(0.75);
    expect(passesCmp / passesAtt).toBeLessThanOrEqual(0.89);
    expect(fouls / n).toBeGreaterThanOrEqual(12.0);
    expect(corners / n).toBeGreaterThanOrEqual(3.0);
  });

  it('high pressing drains significantly more stamina than low pressing', () => {
    const { clubs, squads, tactics } = setupEngT1();
    const hc: Club = clubs[0];
    const ac: Club = clubs[1];
    const highTactic = cloneTactic(tactics.get(hc.id)!);
    highTactic.instructions.pressingIntensity = 'MUCH_MORE_OFTEN';
    const lowTactic = cloneTactic(tactics.get(ac.id)!);
    lowTactic.instructions.pressingIntensity = 'MUCH_LESS_OFTEN';

    let highDrain = 0;
    let lowDrain = 0;
    for (let i = 0; i < 20; i++) {
      const rep = resolveBackgroundMatch({
        fixtureId: `press-${i}`,
        seed: 7100 + i,
        homeClub: hc,
        awayClub: ac,
        homeSquad: squads.get(hc.id)!,
        awaySquad: squads.get(ac.id)!,
        homeTactic: highTactic,
        awayTactic: lowTactic,
      });
      for (const s of highTactic.slots) {
        if (s.position !== 'GK') highDrain += rep.fatigueDelta[s.playerId] ?? 0;
      }
      for (const s of lowTactic.slots) {
        if (s.position !== 'GK') lowDrain += rep.fatigueDelta[s.playerId] ?? 0;
      }
    }
    expect(highDrain).toBeGreaterThan(lowDrain * 1.15);
  });
});
