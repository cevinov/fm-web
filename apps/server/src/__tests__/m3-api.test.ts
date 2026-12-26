import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRng, generateAnnualYouthIntake } from '@fm-web/engine';
import { buildApp } from '../app.js';
import { closeSaveDbHandles, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  expect(first).toBeTruthy();
  return first!.split(';')[0];
}

async function setupAuthedSave(tmpDir: string, revealAttributes = false) {
  const app = await buildApp({ port: 0, dataDir: tmpDir });
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'manager', password: 'strong-password-123' },
  });
  expect(setup.statusCode).toBe(201);
  const cookie = extractCookiePair(setup.headers['set-cookie']);

  const created = await app.inject({
    method: 'POST',
    url: '/api/saves',
    headers: { cookie },
    payload: {
      name: 'M3 Career',
      managerName: 'Coach Test',
      clubSlotKey: 'eng-t1-01',
      seed: 101,
      revealAttributes,
    },
  });
  expect(created.statusCode).toBe(201);
  const { saveId, save } = created.json();
  return { app, cookie, saveId: saveId as string, userClubId: save.userClubId as string };
}

describe('Task 6: Milestone 3 REST APIs, Global Search & Server-Side Masking', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-m3-api-'));
  });

  afterEach(() => {
    closeSaveDbHandles();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces 401 auth and 400 path traversal protection across Milestone 3 endpoints', async () => {
    const { app, cookie } = await setupAuthedSave(tmpDir);
    try {
      const endpoints = [
        '/api/saves/save-abc/staff',
        '/api/saves/save-abc/scouting',
        '/api/saves/save-abc/training',
        '/api/saves/save-abc/medical',
        '/api/saves/save-abc/academy',
        '/api/saves/save-abc/search?q=chel',
      ];
      for (const url of endpoints) {
        const unauth = await app.inject({ method: 'GET', url });
        expect(unauth.statusCode).toBe(401);
      }

      const trav = await app.inject({
        method: 'GET',
        url: '/api/saves/..%2Fsecret/staff',
        headers: { cookie },
      });
      expect(trav.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('prevents exact attribute and hidden CA/PA leaks server-side when revealAttributes is false', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, false);
    try {
      const world = loadWorldSnapshot(tmpDir, saveId);
      const extPlayer = world.players.find(
        (p) => p.clubId !== userClubId && p.clubId !== 'free-agent',
      )!;
      const ownPlayer = world.players.find((p) => p.clubId === userClubId)!;

      // 1. /players/:id omits exact attrs & hidden on external un-scouted player
      const extRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/players/${extPlayer.id}`,
        headers: { cookie },
      });
      expect(extRes.statusCode).toBe(200);
      const extJson = extRes.json();
      expect(extJson.player.scouting.isMasked).toBe(true);
      expect(extJson.player.technical).toBeUndefined();
      expect(extJson.player.hidden).toBeUndefined();
      expect(extJson.player.scouting.ca).toBeNull();
      expect(extJson.player.scouting.pa).toBeNull();
      expect(extJson.player.scouting.hiddenIndicators).toBeNull();

      // Own player is unmasked
      const ownRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/players/${ownPlayer.id}`,
        headers: { cookie },
      });
      expect(ownRes.statusCode).toBe(200);
      expect(ownRes.json().player.scouting.isMasked).toBe(false);
      expect(ownRes.json().player.hidden.ca).toBe(ownPlayer.hidden.ca);

      // 2. /transfers/search omits exact attrs & hidden on external players
      const searchRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/transfers/search?q=${encodeURIComponent(extPlayer.shortName)}`,
        headers: { cookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const hit = searchRes.json().players.find((p: { id: string }) => p.id === extPlayer.id);
      expect(hit).toBeDefined();
      expect(hit.technical).toBeUndefined();
      expect(hit.hidden).toBeUndefined();
      expect(hit.scouting.ca).toBeNull();

      // 3. /scouting/compare masks external player side
      const cmpRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/scouting/compare?playerA=${ownPlayer.id}&playerB=${extPlayer.id}`,
        headers: { cookie },
      });
      expect(cmpRes.statusCode).toBe(200);
      expect(cmpRes.json().playerA.masked.isMasked).toBe(false);
      expect(cmpRes.json().playerB.masked.isMasked).toBe(true);
      expect(cmpRes.json().playerB.masked.ca).toBeNull();

      // 4. Global /search returns players/clubs/staff respecting masking
      const globalRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/search?q=${encodeURIComponent(extPlayer.name.slice(0, 5))}`,
        headers: { cookie },
      });
      expect(globalRes.statusCode).toBe(200);
      expect(Array.isArray(globalRes.json().players)).toBe(true);
      expect(Array.isArray(globalRes.json().clubs)).toBe(true);
      expect(Array.isArray(globalRes.json().staff)).toBe(true);

      // 5. Flip revealAttributes -> true unmasks external player immediately
      const toggleRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/scouting/settings`,
        headers: { cookie },
        payload: { revealAttributes: true },
      });
      expect(toggleRes.statusCode).toBe(200);
      expect(toggleRes.json().revealAttributes).toBe(true);

      const revealedRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/players/${extPlayer.id}`,
        headers: { cookie },
      });
      expect(revealedRes.json().player.scouting.isMasked).toBe(false);
      expect(revealedRes.json().player.hidden.ca).toBe(extPlayer.hidden.ca);
    } finally {
      await app.close();
    }
  });

  it('handles staff hire/assign/delegate/renew/release, training, medical, academy, and squad tier filtering', async () => {
    const { app, cookie, saveId, userClubId } = await setupAuthedSave(tmpDir, false);
    try {
      // Staff hub
      const staffRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/staff`,
        headers: { cookie },
      });
      expect(staffRes.statusCode).toBe(200);
      const staffJson = staffRes.json();
      expect(staffJson.coachingMatrix).toHaveLength(6);
      expect(staffJson.market.length).toBeGreaterThanOrEqual(60);

      // Delegate toggles
      const delRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/staff/delegation`,
        headers: { cookie },
        payload: { delegateTraining: true, delegateScouting: true, delegateU21: false },
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().delegation.delegateTraining).toBe(true);

      // Update coach category assignments
      const coach = staffJson.staff.find((s: { role: string }) => s.role === 'COACH');
      const assignRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/staff/${coach.id}/assignments`,
        headers: { cookie },
        payload: { categories: ['ATTACKING', 'TECHNICAL'] },
      });
      expect(assignRes.statusCode).toBe(200);
      expect(assignRes.json().coachingMatrix).toHaveLength(6);

      // Release coach -> severance paid
      const relRes = await app.inject({
        method: 'DELETE',
        url: `/api/saves/${saveId}/staff/${coach.id}`,
        headers: { cookie },
      });
      expect(relRes.statusCode).toBe(200);
      expect(relRes.json().severanceUsd).toBe(coach.wageWeeklyUsd * 4);

      // Hire replacement coach from market
      const marketCoach = staffJson.market.find((s: { role: string }) => s.role === 'COACH');
      const hireRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/staff/hire`,
        headers: { cookie },
        payload: { staffId: marketCoach.id, wageWeeklyUsd: 8000, contractYears: 2 },
      });
      expect(hireRes.statusCode).toBe(201);

      // Renew newly hired coach
      const renewRes = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/staff/${marketCoach.id}/renew`,
        headers: { cookie },
        payload: { wageWeeklyUsd: 9000, contractYears: 3 },
      });
      expect(renewRes.statusCode).toBe(200);

      // Training team + individual update
      const trTeam = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/training/team`,
        headers: { cookie },
        payload: { focus: 'POSSESSION', intensity: 'LIGHT' },
      });
      expect(trTeam.statusCode).toBe(200);
      expect(trTeam.json().teamPlan.focus).toBe('POSSESSION');

      const trGet = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/training`,
        headers: { cookie },
      });
      const firstPlayerId = trGet.json().players[0].id as string;
      const trInd = await app.inject({
        method: 'PUT',
        url: `/api/saves/${saveId}/training/players/${firstPlayerId}`,
        headers: { cookie },
        payload: { focusArea: 'PASSING_VISION' },
      });
      expect(trInd.statusCode).toBe(200);

      // Medical action
      const medAct = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/medical/players/${firstPlayerId}/action`,
        headers: { cookie },
        payload: { action: 'REST_DAYS', days: 3 },
      });
      expect(medAct.statusCode).toBe(200);
      expect(medAct.json().report.restDaysRemaining).toBe(3);

      // Academy + Youth Intake decision + Squad tier filtering
      const world = loadWorldSnapshot(tmpDir, saveId);
      generateAnnualYouthIntake(world, userClubId, '2026-03-15', createRng(555));
      persistWorldChanges(tmpDir, saveId, world);

      const dashRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/dashboard`,
        headers: { cookie },
      });
      expect(dashRes.json().pendingIntakeCount).toBeGreaterThanOrEqual(6);

      const acadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/academy`,
        headers: { cookie },
      });
      expect(acadRes.statusCode).toBe(200);
      const u21First = acadRes.json().u21Squad[0];
      expect(u21First).toBeDefined();

      // Default /squad returns FIRST_TEAM only (excludes U21)
      const ftSquadRes = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad`,
        headers: { cookie },
      });
      expect(
        ftSquadRes.json().players.some((p: { id: string }) => p.id === u21First.id),
      ).toBe(false);

      // Promote U21 -> appears in /squad
      const promRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/academy/players/${u21First.id}/tier`,
        headers: { cookie },
        payload: { tier: 'FIRST_TEAM' },
      });
      expect(promRes.statusCode).toBe(200);

      const ftSquadAfter = await app.inject({
        method: 'GET',
        url: `/api/saves/${saveId}/squad`,
        headers: { cookie },
      });
      expect(
        ftSquadAfter.json().players.some((p: { id: string }) => p.id === u21First.id),
      ).toBe(true);

      // Youth intake decision
      const intakeItem = acadRes.json().youthIntakes[0];
      const decRes = await app.inject({
        method: 'POST',
        url: `/api/saves/${saveId}/academy/intake/${intakeItem.id}/decision`,
        headers: { cookie },
        payload: { decision: 'SIGN_U21' },
      });
      expect(decRes.statusCode).toBe(200);
      expect(decRes.json().status).toBe('SIGNED_U21');
    } finally {
      await app.close();
    }
  });
});