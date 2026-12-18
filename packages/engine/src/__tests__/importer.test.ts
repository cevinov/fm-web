import { describe, it, expect } from 'vitest';
import {
  POSITION_CODES,
  createRng,
  mapEaFcToFm,
  synthesizePlayerFromSparse,
  parseEaFcCsvToPack,
  applyPackToWorld,
  validateFmPack,
  type FmPackV1,
} from '../index.js';

const DIRTY_EAFC_CSV = [
  '\uFEFFshort_name,long_name,club_name,league_name,player_positions,overall,potential,age,nationality_name,value_eur,wage_eur,pace,shooting,passing,dribbling,defending,physic,attacking_finishing,skill_dribbling,movement_acceleration,movement_sprint_speed,mentality_composure,goalkeeping_reflexes',
  '"Cole Palmer","Cole Jermaine Palmer","Chelsea","Premier League","CAM, RW",86,91,23,"England","€95.5M","€180K",82,85,86,88,52,69,87,89,83,81,88,10',
  '"Robert Sánchez","Robert Lynch Sánchez","Chelsea","Premier League","GK",81,84,27,"Spain","€24M","€95K",45,25,68,52,40,78,12,18,46,44,70,84',
  '"Bad Row No Club","Mystery Player","","Unknown League","ST",notanumber,75,19,"France","","",70,70,60,65,30,60,,,,,,,',
].join('\n');

function collectNumericAttrs(player: ReturnType<typeof synthesizePlayerFromSparse>): number[] {
  return [
    ...Object.values(player.technical),
    ...Object.values(player.mental),
    ...Object.values(player.physical),
    ...Object.values(player.goalkeeping),
    ...Object.values(player.positions),
  ];
}

describe('Real-world EA FC CSV & fm-pack-v1 importer', () => {
  it('maps 1..99 EA FC ratings monotonically onto FM 1..20 scale', () => {
    expect(mapEaFcToFm(99)).toBe(20);
    expect(mapEaFcToFm(85)).toBeGreaterThanOrEqual(16);
    expect(mapEaFcToFm(50)).toBeGreaterThanOrEqual(9);
    expect(mapEaFcToFm(1)).toBe(1);

    let prev = 1;
    for (let rating = 1; rating <= 99; rating++) {
      const mapped = mapEaFcToFm(rating);
      expect(mapped).toBeGreaterThanOrEqual(prev);
      expect(mapped).toBeGreaterThanOrEqual(1);
      expect(mapped).toBeLessThanOrEqual(20);
      expect(Number.isInteger(mapped)).toBe(true);
      prev = mapped;
    }

    expect(mapEaFcToFm(Number.NaN)).toBe(10);
    expect(mapEaFcToFm(150)).toBe(20);
    expect(mapEaFcToFm(-5)).toBe(1);
  });

  it('parses dirty UTF-8 BOM CSV with currency strings, multi-positions, and reports warnings without NaN', () => {
    const parsed = parseEaFcCsvToPack(DIRTY_EAFC_CSV, '2025-26 Real', 2025);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(1);
    const chelsea = parsed.pack!.clubs.find((c) => c.name === 'Chelsea');
    expect(chelsea).toBeDefined();
    expect(chelsea!.leagueSlotKey).toBe('eng-t1');
    const palmer = parsed.pack!.players.find((p) => p.name.includes('Palmer'))!;
    expect(palmer.positions.AMC).toBe(20);
    expect(palmer.positions.AMR).toBeGreaterThanOrEqual(15);
    expect(palmer.technical.finishing).toBeGreaterThanOrEqual(16);
    expect(Number.isNaN(palmer.mental.bravery)).toBe(false);
    expect(palmer.mental.bravery).toBeGreaterThanOrEqual(1);
    expect(palmer.mental.bravery).toBeLessThanOrEqual(20);

    // Currency normalization to USD
    expect(palmer.marketValueUsd).toBeGreaterThan(95_500_000);
    expect(palmer.wageWeeklyUsd).toBeGreaterThan(180_000);
    expect(parsed.stats).toEqual({ clubsParsed: 1, playersParsed: 2, rowsSkipped: 1 });
  });

  it('merges imported real-world clubs/players onto the 10-league world cleanly', () => {
    const parsed = parseEaFcCsvToPack(DIRTY_EAFC_CSV, '2025-26 Real', 2025);
    const { world } = applyPackToWorld(parsed.pack!, 777);
    const chelsea = world.clubs.find((c) => c.name === 'Chelsea')!;
    expect(chelsea).toBeDefined();
    const squad = world.players.filter((p) => p.clubId === chelsea.id);
    expect(squad.some((p) => p.name.includes('Palmer'))).toBe(true);
    // Ensures club still has minimum playable depth (pads missing youth/reserve slots deterministically)
    expect(squad.length).toBeGreaterThanOrEqual(18);
    expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);

    // League structure & fixtures remain intact
    for (const league of world.leagues) {
      const leagueClubs = world.clubs.filter((c) => c.leagueId === league.id);
      expect(leagueClubs).toHaveLength(league.teamCount);
      const fixtures = world.fixtures.filter((f) => f.leagueId === league.id);
      expect(fixtures).toHaveLength(league.teamCount * (league.teamCount - 1));
    }

    // Unique shirt numbers & sufficient wage budget
    const shirts = new Set(squad.map((p) => p.shirtNumber));
    expect(shirts.size).toBe(squad.length);
    const totalWages =
      squad.reduce((s, p) => s + p.wageWeeklyUsd, 0) +
      world.staff.filter((st) => st.clubId === chelsea.id).reduce((s, st) => s + st.wageWeeklyUsd, 0);
    expect(chelsea.wageBudgetWeeklyUsd).toBeGreaterThanOrEqual(totalWages);
  });

  it('synthesizes sparse players deterministically with zero NaNs and strict 1..20 clamping', () => {
    const playerA = synthesizePlayerFromSparse(
      {
        clubId: 'club-eng-t1-01',
        name: 'Test Prospect',
        primaryPosition: 'ST',
        secondaryPositions: ['AML', 'AMC'],
        overall: 78,
        age: 20,
        partialTechnical: { finishing: 17, passing: Number.NaN, dribbling: 99 },
        partialMental: { composure: -4 },
      },
      createRng(42),
    );
    const playerB = synthesizePlayerFromSparse(
      {
        clubId: 'club-eng-t1-01',
        name: 'Test Prospect',
        primaryPosition: 'ST',
        secondaryPositions: ['AML', 'AMC'],
        overall: 78,
        age: 20,
        partialTechnical: { finishing: 17, passing: Number.NaN, dribbling: 99 },
        partialMental: { composure: -4 },
      },
      createRng(42),
    );

    expect(playerA).toEqual(playerB);
    expect(playerA.technical.finishing).toBe(17);
    expect(playerA.technical.dribbling).toBe(20);
    expect(playerA.mental.composure).toBe(1);
    expect(playerA.positions.ST).toBe(20);
    expect(playerA.positions.AML).toBeGreaterThanOrEqual(15);
    expect(playerA.positions.AMC).toBeGreaterThanOrEqual(15);
    expect(playerA.hidden.ca).toBeGreaterThanOrEqual(100);
    expect(playerA.hidden.pa).toBeGreaterThanOrEqual(playerA.hidden.ca);

    for (const val of collectNumericAttrs(playerA)) {
      expect(Number.isFinite(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(1);
      expect(val).toBeLessThanOrEqual(20);
    }
  });

  it('handles all 10 EA FC leagues, 15 EA FC positions, CRLF, escaped quotes, and GBP/USD currencies', () => {
    const csv = [
      'short_name,long_name,club_name,league_name,player_positions,overall,potential,age,nationality_name,value_eur,wage_eur,preferred_foot',
      '"A. One","Alex ""Ace"" One","Club Eng1","Premier League","ST, CF",80,84,24,"England","£50M","£120K","Left"',
      '"B. Two","Ben Two","Club Eng2","EFL Championship","LW",73,77,22,"England","$1,250,000","$15,000","Right"',
      '"C. Three","Carlos Three","Club Esp1","LALIGA EA SPORTS","RW, CAM",82,86,25,"Spain","€30M","€80K","Right"',
      '"D. Four","Diego Four","Club Esp2","LALIGA HYPERMOTION","CM",70,74,26,"Spain","2500000","12000","Right"',
      '"E. Five","Etienne Five","Club Fra1","Ligue 1 McDonald\'s","CDM",79,83,24,"France","€20M","€60K","Right"',
      '"F. Six","Fabien Six","Club Fra2","Ligue 2","LM, RM",68,72,21,"France","€1.2M","€8K","Left"',
      '"G. Seven","Gianni Seven","Club Ita1","Serie A Enilive","LB, LWB",78,80,27,"Italy","€18M","€55K","Left"',
      '"H. Eight","Hector Eight","Club Ita2","Serie B","RB, RWB",69,73,23,"Italy","€1.5M","€9K","Right"',
      '"I. Nine","Ivan Nine","Club Ger1","Bundesliga","CB",83,85,28,"Germany","€40M","€110K","Right"',
      '"J. Ten","Jonas Ten","Club Ger2","2. Bundesliga","GK",71,75,25,"Germany","€2M","€10K","Right"',
    ].join('\r\n');

    const parsed = parseEaFcCsvToPack(csv, 'All Leagues', 2025);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.pack!.clubs).toHaveLength(10);
    expect(parsed.pack!.clubs.map((c) => c.leagueSlotKey)).toEqual([
      'eng-t1',
      'eng-t2',
      'esp-t1',
      'esp-t2',
      'fra-t1',
      'fra-t2',
      'ita-t1',
      'ita-t2',
      'ger-t1',
      'ger-t2',
    ]);

    const playersByClub = new Map(parsed.pack!.players.map((p) => [p.clubName, p]));
    expect(playersByClub.get('Club Eng1')!.name).toBe('Alex "Ace" One');
    expect(playersByClub.get('Club Eng1')!.primaryPosition).toBe('ST');
    expect(playersByClub.get('Club Eng1')!.preferredFoot).toBe('LEFT');
    expect(playersByClub.get('Club Eng1')!.marketValueUsd).toBeGreaterThan(50_000_000);
    expect(playersByClub.get('Club Eng2')!.primaryPosition).toBe('AML');
    expect(playersByClub.get('Club Eng2')!.marketValueUsd).toBe(1_250_000);
    expect(playersByClub.get('Club Eng2')!.wageWeeklyUsd).toBe(15_000);
    expect(playersByClub.get('Club Esp1')!.primaryPosition).toBe('AMR');
    expect(playersByClub.get('Club Esp1')!.positions.AMC).toBeGreaterThanOrEqual(15);
    expect(playersByClub.get('Club Esp2')!.primaryPosition).toBe('MC');
    expect(playersByClub.get('Club Fra1')!.primaryPosition).toBe('DM');
    expect(playersByClub.get('Club Fra2')!.primaryPosition).toBe('ML');
    expect(playersByClub.get('Club Fra2')!.positions.MR).toBeGreaterThanOrEqual(15);
    expect(playersByClub.get('Club Ita1')!.primaryPosition).toBe('DL');
    expect(playersByClub.get('Club Ita1')!.positions.WBL).toBeGreaterThanOrEqual(15);
    expect(playersByClub.get('Club Ita2')!.primaryPosition).toBe('DR');
    expect(playersByClub.get('Club Ita2')!.positions.WBR).toBeGreaterThanOrEqual(15);
    expect(playersByClub.get('Club Ger1')!.primaryPosition).toBe('DC');
    expect(playersByClub.get('Club Ger2')!.primaryPosition).toBe('GK');

    for (const p of parsed.pack!.players) {
      for (const code of POSITION_CODES) {
        expect(p.positions[code]).toBeGreaterThanOrEqual(1);
        expect(p.positions[code]).toBeLessThanOrEqual(20);
      }
    }
  });

  it('rejects empty or headerless CSVs with clear errors', () => {
    const emptyRes = parseEaFcCsvToPack('   ', 'Empty', 2025);
    expect(emptyRes.pack).toBeNull();
    expect(emptyRes.errors.length).toBeGreaterThan(0);

    const missingCols = parseEaFcCsvToPack('foo,bar\n1,2', 'BadCols', 2025);
    expect(missingCols.pack).toBeNull();
    expect(missingCols.errors.length).toBeGreaterThan(0);
  });

  it('validates fm-pack-v1 packs and applies partial slot-key override + sparse packs deterministically', () => {
    const invalid = validateFmPack({ schemaVersion: 'wrong' });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);

    const overridePack: FmPackV1 = {
      schemaVersion: 'fm-pack-v1',
      name: 'Override Test',
      seasonYear: 2025,
      source: 'json-override',
      clubs: [],
      players: [],
      clubOverrides: [
        {
          slotKey: 'eng-t1-02',
          name: 'Custom North FC',
          shortName: 'CNF',
          stadiumName: 'Custom Ground',
        },
      ],
      sparsePlayers: [
        {
          clubId: 'eng-t1-02',
          name: 'Star Academy Striker',
          primaryPosition: 'ST',
          overall: 84,
          potential: 92,
          age: 19,
        },
      ],
    };

    const validRes = validateFmPack(overridePack);
    expect(validRes.valid).toBe(true);
    expect(validRes.errors).toHaveLength(0);

    const worldA = applyPackToWorld(overridePack, 555);
    const worldB = applyPackToWorld(overridePack, 555);
    expect(worldA.world).toEqual(worldB.world);

    const overriddenClub = worldA.world.clubs.find((c) => c.slotKey === 'eng-t1-02')!;
    expect(overriddenClub.name).toBe('Custom North FC');
    expect(overriddenClub.shortName).toBe('CNF');
    expect(overriddenClub.stadiumName).toBe('Custom Ground');

    const squad = worldA.world.players.filter((p) => p.clubId === overriddenClub.id);
    expect(squad.some((p) => p.name === 'Star Academy Striker')).toBe(true);
    expect(squad.length).toBeGreaterThanOrEqual(18);
    expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);
  });

  it('validates malformed player payloads and pads 0-GK squads with at least 2 GKs', () => {
    const malformed = validateFmPack({
      schemaVersion: 'fm-pack-v1',
      name: 'Broken Player Pack',
      seasonYear: 2025,
      source: 'json-full',
      clubs: [],
      players: [
        {
          clubName: 'Chelsea',
          name: 'Broken Player',
          primaryPosition: 'ST',
          age: 22,
        },
      ],
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.errors.some((e) => e.includes('hidden'))).toBe(true);

    const outfieldOnlyPack: FmPackV1 = {
      schemaVersion: 'fm-pack-v1',
      name: 'No GK Squad Pack',
      seasonYear: 2025,
      source: 'json-sparse',
      clubs: [],
      players: [],
      sparsePlayers: Array.from({ length: 20 }, (_, idx) => ({
        clubId: 'eng-t1-03',
        name: `Outfielder ${idx + 1}`,
        primaryPosition: 'MC' as const,
        overall: 76,
      })),
    };
    const { world } = applyPackToWorld(outfieldOnlyPack, 999);
    const club = world.clubs.find((c) => c.slotKey === 'eng-t1-03')!;
    const squad = world.players.filter((p) => p.clubId === club.id);
    expect(squad.length).toBe(22);
    expect(squad.filter((p) => p.positions.GK >= 15).length).toBeGreaterThanOrEqual(2);
  });

  it('rejects incomplete FmPackPlayer attribute objects ({} or missing individual keys) in validateFmPack and applyPackToWorld', () => {
    const cloneJson = <T>(val: T): T => JSON.parse(JSON.stringify(val)) as T;
    const basePack = parseEaFcCsvToPack(DIRTY_EAFC_CSV, 'Complete Base', 2025).pack!;
    const templatePlayer = cloneJson(basePack.players[0]);

    // 1. Rejects empty `{}` objects for any of the 6 attribute groups
    const groupNames = [
      'positions',
      'technical',
      'mental',
      'physical',
      'goalkeeping',
      'hidden',
    ] as const;
    for (const group of groupNames) {
      const candidate = cloneJson(basePack);
      (candidate.players[0] as unknown as Record<string, unknown>)[group] = {};
      const res = validateFmPack(candidate);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes(`players[0].${group}.`))).toBe(true);
      expect(() => applyPackToWorld(candidate, 101)).toThrow(/Invalid fm-pack-v1/);
    }

    // 2. Rejects a single omitted key in each attribute group
    const sampleMissingKey: Record<(typeof groupNames)[number], string> = {
      positions: 'ST',
      technical: 'finishing',
      mental: 'bravery',
      physical: 'pace',
      goalkeeping: 'reflexes',
      hidden: 'consistency',
    };
    for (const group of groupNames) {
      const candidate = {
        ...basePack,
        source: 'json-full' as const,
        players: [cloneJson(templatePlayer)],
      };
      const groupObj = candidate.players[0][group] as unknown as Record<string, unknown>;
      delete groupObj[sampleMissingKey[group]];
      const res = validateFmPack(candidate);
      expect(res.valid).toBe(false);
      expect(
        res.errors.some((e) =>
          e.includes(`players[0].${group}.${sampleMissingKey[group]}`),
        ),
      ).toBe(true);
    }

    // 3. Complete FmPackPlayer with out-of-range value warns in validateFmPack and clamps cleanly in applyPackToWorld
    const clampedPack: FmPackV1 = {
      ...basePack,
      source: 'json-full',
      players: [
        {
          ...cloneJson(templatePlayer),
          clubSlotKey: 'eng-t1-01',
          technical: {
            ...templatePlayer.technical,
            finishing: 25,
          },
          hidden: {
            ...templatePlayer.hidden,
            consistency: 25,
          },
        },
      ],
    };
    const validRes = validateFmPack(clampedPack);
    expect(validRes.valid).toBe(true);
    expect(validRes.warnings.some((w) => w.includes('technical.finishing'))).toBe(true);
    expect(validRes.warnings.some((w) => w.includes('hidden.consistency'))).toBe(true);

    const { world } = applyPackToWorld(clampedPack, 101);
    const imported = world.players.find((p) => p.name === templatePlayer.name)!;
    expect(imported.technical.finishing).toBe(20);
    expect(imported.hidden.consistency).toBe(20);
  });

  it('parses EA SPORTS FC 27 60-column schema, computes age from birthdate, and excludes Women’s Football cleanly', () => {
    const fc27Csv = [
      'id,common_name,first_name,last_name,overall,position,other_positions,club,league,country,gender,foot,birthdate,pace,shooting,passing,dribbling,defending,physicality,crossing,finishing,heading_accuracy,short_passing,volleys,curve,free_kick_accuracy,long_passing,ball_control,acceleration,sprint_speed,agility,reactions,balance,shot_power,jumping,stamina,strength,long_shots,aggression,interceptions,positioning,vision,penalties,composure,awareness,standing_tackle,sliding_tackle,gk_diving,gk_handling,gk_kicking,gk_positioning,gk_reflexes',
      '257534,,Cole,Palmer,87,CAM,"RW ST",Chelsea,Premier League,England,Men\'s Football,Left,2002-05-06,82,86,87,89,52,70,84,88,65,88,83,86,85,84,90,83,81,86,87,80,85,68,82,66,85,58,55,86,89,90,89,54,50,42,,,,,',
      '227125,,Sam,Kerr,90,ST,"LW",Chelsea,Premier League,Australia,Women\'s Football,Right,1993-09-10,85,90,78,88,45,84,74,92,88,80,89,78,70,72,88,86,85,86,91,83,87,90,84,82,80,68,48,92,80,82,89,42,40,35,,,,,',
      '235883,,Robert,Sanchez,81,GK,"",Chelsea,Premier League,Spain,Men\'s Football,Right,1997-11-18,,,,,,,15,12,18,45,12,15,14,42,35,48,46,55,80,52,55,75,45,76,14,42,20,15,48,22,70,18,16,14,82,79,76,80,85',
    ].join('\n');

    const res = parseEaFcCsvToPack(fc27Csv, 'EA SPORTS FC 27', 2026);
    expect(res.errors).toHaveLength(0);
    expect(res.pack).not.toBeNull();
    expect(res.stats?.clubsParsed).toBe(1);
    expect(res.stats?.playersParsed).toBe(2);

    const palmer = res.pack!.players.find((p) => p.name === 'Cole Palmer')!;
    expect(palmer).toBeDefined();
    expect(palmer.age).toBe(24);
    expect(palmer.dateOfBirth).toBe('2002-05-06');
    expect(palmer.preferredFoot).toBe('LEFT');
    expect(palmer.positions.AMC).toBe(20);
    expect(palmer.positions.AMR).toBeGreaterThanOrEqual(14);
    expect(palmer.positions.ST).toBeGreaterThanOrEqual(14);
    expect(palmer.technical.finishing).toBe(mapEaFcToFm(88));
    expect(palmer.technical.freeKickTaking).toBe(mapEaFcToFm(85));
    expect(palmer.technical.marking).toBe(mapEaFcToFm(54));
    expect(Number.isFinite(palmer.marketValueUsd)).toBe(true);
    expect(palmer.marketValueUsd).toBeGreaterThan(0);
    expect(Number.isFinite(palmer.wageWeeklyUsd)).toBe(true);
    expect(palmer.wageWeeklyUsd).toBeGreaterThan(0);

    const gk = res.pack!.players.find((p) => p.name === 'Robert Sanchez')!;
    expect(gk).toBeDefined();
    expect(gk.goalkeeping.reflexes).toBe(mapEaFcToFm(85));
    expect(gk.age).toBe(28);

    // Women's row excluded cleanly without per-row spam
    expect(res.pack!.players.some((p) => p.name.includes('Kerr'))).toBe(false);
    expect(res.warnings.some((w) => /women|female/i.test(w))).toBe(true);
  });

  it('matches imported real clubs to their canonical kit colors and stadiums regardless of rating rank or promotion/relegation', () => {
    const pack: FmPackV1 = {
      schemaVersion: 'fm-pack-v1',
      name: 'FC 27 Identity Test',
      seasonYear: 2027,
      source: 'eafc-csv',
      clubs: [
        // Deliberately ranked differently from starter slot order (Arsenal > Man City > Liverpool > Man Utd > Chelsea)
        { leagueSlotKey: 'eng-t1', name: 'Arsenal', shortName: 'ARS', reputation: 8608 },
        { leagueSlotKey: 'eng-t1', name: 'Manchester City', shortName: 'MCI', reputation: 8525 },
        { leagueSlotKey: 'eng-t1', name: 'Liverpool', shortName: 'LIV', reputation: 8405 },
        { leagueSlotKey: 'eng-t1', name: 'Man Utd', shortName: 'MNU', reputation: 8255 },
        { leagueSlotKey: 'eng-t1', name: 'Chelsea', shortName: 'CHE', reputation: 8218 },
        { leagueSlotKey: 'eng-t1', name: 'Aston Villa', shortName: 'AVL', reputation: 8060 },
        { leagueSlotKey: 'eng-t1', name: 'Newcastle Utd', shortName: 'NEW', reputation: 8000 },
        // Promoted from eng-t2 into eng-t1
        { leagueSlotKey: 'eng-t1', name: 'Sunderland', shortName: 'SUN', reputation: 7200 },
        // Relegated from eng-t1 into eng-t2
        { leagueSlotKey: 'eng-t2', name: 'West Ham', shortName: 'WHU', reputation: 7400 },
        // Brand-new club not in starter templates
        { leagueSlotKey: 'eng-t2', name: 'Custom Promoted FC', shortName: 'CPF', reputation: 6200 },
        // Unlicensed EA FC Serie A names
        { leagueSlotKey: 'ita-t1', name: 'Milano FC', shortName: 'ACM', reputation: 8500 },
        { leagueSlotKey: 'ita-t1', name: 'Lombardia FC', shortName: 'INT', reputation: 8400 },
      ],
      players: [],
    };

    const { world } = applyPackToWorld(pack, 2027);
    const byName = (name: string) => world.clubs.find((c) => c.name === name)!;

    expect(byName('Chelsea').slotKey).toBe('eng-t1-01');
    expect(byName('Chelsea').primaryColor).toBe('#034694');
    expect(byName('Chelsea').stadiumName).toBe('Bridge Arena');

    expect(byName('Arsenal').slotKey).toBe('eng-t1-02');
    expect(byName('Arsenal').primaryColor).toBe('#EF0107');
    expect(byName('Arsenal').stadiumName).toBe('Holloway Ground');

    expect(byName('Manchester City').slotKey).toBe('eng-t1-03');
    expect(byName('Manchester City').primaryColor).toBe('#6CABDD');
    expect(byName('Manchester City').stadiumName).toBe('Eastlands Bowl');

    expect(byName('Liverpool').slotKey).toBe('eng-t1-04');
    expect(byName('Liverpool').primaryColor).toBe('#C8102E');
    expect(byName('Liverpool').stadiumName).toBe('Stanley Park Ground');

    expect(byName('Man Utd').slotKey).toBe('eng-t1-05');
    expect(byName('Man Utd').primaryColor).toBe('#DA291C');
    expect(byName('Man Utd').stadiumName).toBe('Canal End Stadium');

    expect(byName('Newcastle Utd').slotKey).toBe('eng-t1-07');
    expect(byName('Newcastle Utd').primaryColor).toBe('#241F20');
    expect(byName('Newcastle Utd').stadiumName).toBe('Barrack Road Ground');

    expect(byName('Aston Villa').slotKey).toBe('eng-t1-08');
    expect(byName('Aston Villa').primaryColor).toBe('#670E36');
    expect(byName('Aston Villa').stadiumName).toBe('Aston Brook Park');

    // Cross-tier promoted Sunderland keeps Premier Tier leagueId + Wearside identity
    expect(byName('Sunderland').leagueId).toBe('league-eng-t1');
    expect(byName('Sunderland').primaryColor).toBe('#EB172B');
    expect(byName('Sunderland').stadiumName).toBe('Monkwearmouth Arena');

    // Cross-tier relegated West Ham keeps Championship Tier leagueId + Stratford Park identity
    expect(byName('West Ham').leagueId).toBe('league-eng-t2');
    expect(byName('West Ham').primaryColor).toBe('#7A263A');
    expect(byName('West Ham').stadiumName).toBe('Stratford Park');

    // Unknown club gets its own clean stadium name rather than a random unrelated club's stadium
    expect(byName('Custom Promoted FC').stadiumName).toBe('Custom Promoted FC Stadium');

    // EA FC Italian unlicensed names match Inter / AC Milan slots accurately
    expect(byName('Lombardia FC').slotKey).toBe('ita-t1-01');
    expect(byName('Lombardia FC').primaryColor).toBe('#010E80');
    expect(byName('Lombardia FC').stadiumName).toBe('Navigli Arena');

    expect(byName('Milano FC').slotKey).toBe('ita-t1-02');
    expect(byName('Milano FC').primaryColor).toBe('#FB090B');
    expect(byName('Milano FC').stadiumName).toBe('Lombard North');
  });
});
