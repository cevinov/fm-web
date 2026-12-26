import { describe, expect, it } from 'vitest';
import {
  TOP_FIVE_PYRAMIDS,
  computeFfpStatus,
  generateStarterWorld,
  processMonthlyFinances,
  rolloverSeason,
  createRng,
} from '../index.js';
import { mapEaFcLeagueToSlotKey } from '../importer/eafc-adapter.js';

describe('Full EA FC Real-Data 13-League Pyramid Expansion', () => {
  it('generates 5 nations, 13 leagues, 266 playable clubs, and 48 outer-world clubs', () => {
    const world = generateStarterWorld(101, 2025);
    expect(world.nations).toHaveLength(5);
    expect(world.leagues).toHaveLength(13);

    const playable = world.clubs.filter((c) => !c.isOuterWorld);
    const outer = world.clubs.filter((c) => c.isOuterWorld);
    expect(playable).toHaveLength(266);
    expect(outer).toHaveLength(48);

    const engLeagues = world.leagues.filter((l) => l.nationId === 'nation-eng').sort((a, b) => a.tier - b.tier);
    expect(engLeagues.map((l) => `${l.slotKey}:${l.teamCount}`)).toEqual([
      'eng-t1:20',
      'eng-t2:24',
      'eng-t3:24',
      'eng-t4:24',
    ]);

    const gerLeagues = world.leagues.filter((l) => l.nationId === 'nation-ger').sort((a, b) => a.tier - b.tier);
    expect(gerLeagues.map((l) => `${l.slotKey}:${l.teamCount}`)).toEqual([
      'ger-t1:18',
      'ger-t2:18',
      'ger-t3:20',
    ]);

    expect(TOP_FIVE_PYRAMIDS.reduce((sum, n) => sum + n.leagues.length, 0)).toBe(13);
  });

  it('maps EFL League One, EFL League Two, and 3. Liga aliases cleanly in EA FC CSV adapter', () => {
    expect(mapEaFcLeagueToSlotKey('EFL League One')).toBe('eng-t3');
    expect(mapEaFcLeagueToSlotKey('Sky Bet League One')).toBe('eng-t3');
    expect(mapEaFcLeagueToSlotKey('EFL League Two')).toBe('eng-t4');
    expect(mapEaFcLeagueToSlotKey('Sky Bet League Two')).toBe('eng-t4');
    expect(mapEaFcLeagueToSlotKey('3. Liga')).toBe('ger-t3');
    expect(mapEaFcLeagueToSlotKey('German 3. Liga')).toBe('ger-t3');
  });

  it('promotes and relegates across every consecutive tier boundary (1<->2, 2<->3, 3<->4) while keeping team counts intact', () => {
    const world = generateStarterWorld(202, 2025);
    const beforeCounts = new Map<string, number>();
    for (const lg of world.leagues) {
      beforeCounts.set(lg.id, world.clubs.filter((c) => c.leagueId === lg.id && !c.isOuterWorld).length);
    }

    const rolled = rolloverSeason(world, createRng(777));
    expect(rolled.promotions.some((p) => p.fromLeagueId === 'league-eng-t3' && p.toLeagueId === 'league-eng-t2')).toBe(true);
    expect(rolled.relegations.some((r) => r.fromLeagueId === 'league-eng-t2' && r.toLeagueId === 'league-eng-t3')).toBe(true);
    expect(rolled.promotions.some((p) => p.fromLeagueId === 'league-eng-t4' && p.toLeagueId === 'league-eng-t3')).toBe(true);
    expect(rolled.relegations.some((r) => r.fromLeagueId === 'league-eng-t3' && r.toLeagueId === 'league-eng-t4')).toBe(true);
    expect(rolled.promotions.some((p) => p.fromLeagueId === 'league-ger-t3' && p.toLeagueId === 'league-ger-t2')).toBe(true);
    expect(rolled.relegations.some((r) => r.fromLeagueId === 'league-ger-t2' && r.toLeagueId === 'league-ger-t3')).toBe(true);

    for (const lg of rolled.world.leagues) {
      const afterCount = rolled.world.clubs.filter((c) => c.leagueId === lg.id && !c.isOuterWorld).length;
      expect(afterCount).toBe(beforeCounts.get(lg.id));
    }
  });

  it('scales Tier 3 and Tier 4 FFP limits and monthly TV revenues realistically below Tier 2', () => {
    const world = generateStarterWorld(303, 2025);
    const t2Club = world.clubs.find((c) => c.leagueId === 'league-eng-t2')!;
    const t3Club = world.clubs.find((c) => c.leagueId === 'league-eng-t3')!;
    const t4Club = world.clubs.find((c) => c.leagueId === 'league-eng-t4')!;

    const ffp2 = computeFfpStatus(world, t2Club.id);
    const ffp3 = computeFfpStatus(world, t3Club.id);
    const ffp4 = computeFfpStatus(world, t4Club.id);
    expect(ffp2.maxAllowedLossUsd).toBeGreaterThan(ffp3.maxAllowedLossUsd);
    expect(ffp3.maxAllowedLossUsd).toBeGreaterThan(ffp4.maxAllowedLossUsd);

    processMonthlyFinances(world, '2025-08-01');
    const tvOf = (clubId: string) =>
      (world.financeLedger ?? []).find((e) => e.clubId === clubId && e.category === 'TV_BROADCAST')?.amountUsd ?? 0;
    expect(tvOf(t2Club.id)).toBeGreaterThan(tvOf(t3Club.id));
    expect(tvOf(t3Club.id)).toBeGreaterThan(tvOf(t4Club.id));
  });
});
