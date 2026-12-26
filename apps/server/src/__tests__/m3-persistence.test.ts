import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FREE_AGENT_STAFF_CLUB_ID,
  generateStarterWorld,
  type ClubDelegationSettings,
  type ClubTrainingPlan,
  type DevelopmentLogEntry,
  type PlayerTrainingFocus,
  type ScoutingAssignment,
  type ScoutingKnowledgeEntry,
  type StaffCoachingAssignment,
  type YouthIntakeCandidate,
} from '@fm-web/engine';
import {
  closeSaveDbHandles,
  createSaveDb,
  getSaveMetaState,
  loadWorldSnapshot,
  openSaveDb,
  persistWorldChanges,
} from '../db/save-db.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-web-m3-db-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  closeSaveDbHandles();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Task 5: SQLite Schema v3, Auto-Migration & Round-Trip', () => {
  it('round-trips all Milestone 3 tables and Player.extras_json fields losslessly', () => {
    const dataDir = makeTempDir();
    const saveId = 'm3-roundtrip';
    const world = generateStarterWorld(101, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;
    const player = world.players.find((p) => p.clubId === chelsea.id)!;
    const extPlayer = world.players.find((p) => p.clubId !== chelsea.id)!;
    const scout = world.staff.find((s) => s.clubId === chelsea.id && s.role === 'CHIEF_SCOUT')!;

    player.squadTier = 'U21';
    player.isYouthContract = true;
    player.devXp = 42.5;
    player.restDaysRemaining = 3;
    player.lightRehab = true;
    player.playThroughKnock = true;

    const assignment: ScoutingAssignment = {
      id: 'sa-1',
      clubId: chelsea.id,
      scoutStaffId: scout.id,
      targetType: 'FOCUS',
      targetId: 'focus-st-u21',
      focusPosition: 'ST',
      focusMaxAge: 21,
      knowledgePct: 45,
      reportJson: JSON.stringify({ note: 'Sharp finisher' }),
      status: 'ACTIVE',
      startedDate: world.currentDate,
      updatedAt: 123456,
    };
    const knowledge: ScoutingKnowledgeEntry = {
      clubId: chelsea.id,
      playerId: extPlayer.id,
      knowledgePct: 78,
      updatedDate: world.currentDate,
    };
    const trainingPlan: ClubTrainingPlan = {
      clubId: chelsea.id,
      focus: 'ATTACKING',
      intensity: 'HEAVY',
      updatedDate: world.currentDate,
    };
    const playerFocus: PlayerTrainingFocus = {
      playerId: player.id,
      clubId: chelsea.id,
      focusArea: 'POSITION_RETRAIN',
      targetPosition: 'AMR',
      updatedDate: world.currentDate,
    };
    const devLog: DevelopmentLogEntry = {
      id: 'dev-1',
      clubId: chelsea.id,
      playerId: player.id,
      date: world.currentDate,
      seasonYear: 2025,
      attributeKey: 'finishing',
      oldValue: 12,
      newValue: 13,
      delta: 1,
      reason: 'ATTACKING training (HEAVY)',
    };
    const intakeCandidate: YouthIntakeCandidate = {
      id: 'intake-1',
      clubId: chelsea.id,
      seasonYear: 2025,
      intakeDate: '2026-03-15',
      player: { ...player, id: 'player-intake-1', age: 16 },
      status: 'PENDING',
    };
    const coachAssign: StaffCoachingAssignment = {
      clubId: chelsea.id,
      staffId: scout.id,
      category: 'TACTICAL',
    };
    const delegation: ClubDelegationSettings = {
      clubId: chelsea.id,
      delegateTraining: true,
      delegateScouting: true,
      delegateU21: false,
    };

    world.revealAttributes = true;
    world.scoutingAssignments = [assignment];
    world.scoutingKnowledge = [knowledge];
    world.trainingPlans = [trainingPlan];
    world.playerTrainingFocus = [playerFocus];
    world.developmentLog = [devLog];
    world.youthIntakes = [intakeCandidate];
    world.staffCoachingAssignments = [coachAssign];
    world.clubDelegation = [delegation];

    createSaveDb(dataDir, saveId, world, chelsea.id, 'Boss');
    const meta = getSaveMetaState(dataDir, saveId);
    expect(meta.schemaVersion).toBe(3);
    expect(meta.revealAttributes).toBe(true);

    const loaded = loadWorldSnapshot(dataDir, saveId);
    expect(loaded.revealAttributes).toBe(true);
    expect(loaded.scoutingAssignments).toEqual([assignment]);
    expect(loaded.scoutingKnowledge).toEqual([knowledge]);
    expect(loaded.trainingPlans).toEqual([trainingPlan]);
    expect(loaded.playerTrainingFocus).toEqual([playerFocus]);
    expect(loaded.developmentLog).toEqual([devLog]);
    expect(loaded.youthIntakes).toEqual([intakeCandidate]);
    expect(loaded.staffCoachingAssignments).toEqual([coachAssign]);
    expect(loaded.clubDelegation).toEqual([delegation]);
    expect((loaded.u21Fixtures ?? []).length).toBeGreaterThan(0);

    const loadedPlayer = loaded.players.find((p) => p.id === player.id)!;
    expect(loadedPlayer.squadTier).toBe('U21');
    expect(loadedPlayer.isYouthContract).toBe(true);
    expect(loadedPlayer.devXp).toBe(42.5);
    expect(loadedPlayer.restDaysRemaining).toBe(3);
    expect(loadedPlayer.lightRehab).toBe(true);
    expect(loadedPlayer.playThroughKnock).toBe(true);

    // Update & re-persist with revealAttributes flipped back to false
    loaded.revealAttributes = false;
    persistWorldChanges(dataDir, saveId, loaded);
    expect(getSaveMetaState(dataDir, saveId).revealAttributes).toBe(false);
    expect(loadWorldSnapshot(dataDir, saveId).revealAttributes).toBe(false);
  });

  it('auto-migrates a raw v2 save DB to v3 and backfills staff market, assignments, delegation, and U21 fixtures idempotently', () => {
    const dataDir = makeTempDir();
    const saveId = 'legacy-v2';
    const world = generateStarterWorld(202, 2025);
    const chelsea = world.clubs.find((c) => c.slotKey === 'eng-t1-01')!;

    // Strip M3 entities before creating, then downgrade schema_version to 2 & drop M3 tables/cols
    world.staff = world.staff.filter((s) => s.clubId !== FREE_AGENT_STAFF_CLUB_ID);
    world.staffCoachingAssignments = [];
    world.clubDelegation = [];
    world.u21Fixtures = [];
    createSaveDb(dataDir, saveId, world, chelsea.id, 'Legacy Manager');

    const dbPath = path.join(dataDir, 'saves', `${saveId}.db`);
    const raw = new Database(dbPath);
    raw.exec(`
      UPDATE meta_state SET schema_version = 2;
      DROP TABLE IF EXISTS scouting_knowledge;
      DROP TABLE IF EXISTS training_plans;
      DROP TABLE IF EXISTS player_training_focus;
      DROP TABLE IF EXISTS development_log;
      DROP TABLE IF EXISTS u21_fixtures;
      DROP TABLE IF EXISTS youth_intakes;
      DROP TABLE IF EXISTS staff_coaching_assignments;
      DROP TABLE IF EXISTS club_delegation;
    `);
    raw.close();

    // Opening migrates v2 -> v3
    const opened = openSaveDb(dataDir, saveId);
    const vRow = opened.sqlite
      .prepare('SELECT schema_version FROM meta_state WHERE id = 1')
      .get() as { schema_version: number };
    expect(vRow.schema_version).toBe(3);
    opened.close();

    const loaded1 = loadWorldSnapshot(dataDir, saveId);
    const market1 = loaded1.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID);
    expect(market1.length).toBeGreaterThanOrEqual(60);
    expect((loaded1.staffCoachingAssignments ?? []).length).toBeGreaterThan(0);
    expect((loaded1.clubDelegation ?? []).length).toBeGreaterThan(0);
    expect((loaded1.u21Fixtures ?? []).length).toBeGreaterThan(0);
    expect(loaded1.revealAttributes).toBe(false);

    // Second load must NOT duplicate backfilled rows
    const loaded2 = loadWorldSnapshot(dataDir, saveId);
    expect(loaded2.staff.filter((s) => s.clubId === FREE_AGENT_STAFF_CLUB_ID).length).toBe(
      market1.length,
    );
    expect((loaded2.staffCoachingAssignments ?? []).length).toBe(
      (loaded1.staffCoachingAssignments ?? []).length,
    );
    expect((loaded2.u21Fixtures ?? []).length).toBe((loaded1.u21Fixtures ?? []).length);
  });
});