import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  buildJobInterview,
  createDefaultManagerState,
  createDefaultTactic,
  createRng,
  diffIsoDays,
  ensureVacanciesForUnemployed,
  evaluateJobInterview,
  switchUserClub,
  type JobVacancy,
  type WorldSnapshot,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import { createCheckpoint } from '../db/checkpoints.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';

const interviewBodySchema = z.object({
  answers: z.record(z.string(), z.string()),
});

export interface RegisterJobRoutesOptions {
  onSaveMutated?: (saveId: string) => void;
}

function estimateManagerReputation(world: WorldSnapshot, userClubId: string): number {
  const club = world.clubs.find((c) => c.id === userClubId);
  const base = club ? club.reputation : 4500;
  const score = world.managerState?.performanceScore ?? 65;
  return Math.max(1500, Math.round(base * (0.65 + (score / 100) * 0.45)));
}

function enrichVacancy(
  v: JobVacancy,
  world: WorldSnapshot,
  userRep: number,
  userClubId: string,
) {
  const club = world.clubs.find((c) => c.id === v.clubId);
  const league = world.leagues.find((l) => l.id === v.leagueId);
  const nation = league ? world.nations.find((n) => n.id === league.nationId) : undefined;
  return {
    ...v,
    clubName: club?.name ?? v.clubId,
    clubShortName: club?.shortName ?? v.clubId.slice(0, 3).toUpperCase(),
    primaryColor: club?.primaryColor ?? '#3b82f6',
    secondaryColor: club?.secondaryColor ?? '#1e293b',
    clubReputation: club?.reputation ?? 0,
    stadiumCapacity: club?.stadiumCapacity ?? 0,
    balanceUsd: club?.balanceUsd ?? 0,
    transferBudgetUsd: club?.transferBudgetUsd ?? 0,
    wageBudgetWeeklyUsd: club?.wageBudgetWeeklyUsd ?? 0,
    boardConfidence: club?.boardConfidence ?? 70,
    leagueName: league?.name ?? v.leagueId,
    nationId: league?.nationId ?? '',
    nationCode: nation?.code ?? '',
    nationName: nation?.name ?? '',
    isCurrentClub: v.clubId === userClubId,
    reputationMatch:
      userRep >= v.minReputation
        ? 'STRONG'
        : userRep >= v.minReputation - 1200
          ? 'STRETCH'
          : 'LONG_SHOT',
  };
}

/**
 * Registers Milestone 4 Job Market, Interviews, Club Switching & Resignation REST routes.
 */
export function registerJobRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
  options: RegisterJobRoutesOptions = {},
): void {
  app.get('/api/saves/:saveId/jobs', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const query = req.query as { nationId?: string; tier?: string } | undefined;
    const nationFilter = query?.nationId?.trim() || undefined;
    const parsedTier = query?.tier ? Number.parseInt(query.tier, 10) : undefined;
    const tierFilter = parsedTier && Number.isFinite(parsedTier) ? parsedTier : undefined;

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);

      // Guarantee open reachable vacancies when sacked/unemployed
      if (world.managerState?.status === 'SACKED') {
        const beforeCount = (world.jobVacancies ?? []).length;
        const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
        ensureVacanciesForUnemployed(
          world,
          world.currentDate,
          createRng(world.seed + daySalt * 41 + 8801),
          meta.userClubId,
        );
        if ((world.jobVacancies ?? []).length !== beforeCount) {
          persistWorldChanges(config.dataDir, safeSaveId, world);
        }
      }

      const userRep = estimateManagerReputation(world, meta.userClubId);
      let vacancies = (world.jobVacancies ?? [])
        .filter((v) => v.status !== 'CLOSED' && v.status !== 'ACCEPTED')
        .map((v) => enrichVacancy(v, world, userRep, meta.userClubId));

      if (nationFilter) {
        vacancies = vacancies.filter((v) => v.nationId === nationFilter);
      }
      if (tierFilter !== undefined) {
        vacancies = vacancies.filter((v) => v.tier === tierFilter);
      }

      vacancies.sort((a, b) => {
        const priority = (s: string) =>
          s === 'OFFERED' ? 0 : s === 'INTERVIEWING' ? 1 : s === 'APPLIED' ? 2 : s === 'OPEN' ? 3 : 4;
        return (
          priority(a.status) - priority(b.status) ||
          b.postedDate.localeCompare(a.postedDate) ||
          b.clubReputation - a.clubReputation
        );
      });

      return {
        userClubId: meta.userClubId,
        currentDate: world.currentDate,
        managerState: world.managerState ?? createDefaultManagerState(),
        managerReputationEstimate: userRep,
        vacancies,
        managerHistory: [...(world.managerHistory ?? [])].reverse(),
        nations: world.nations,
        leagues: world.leagues,
      };
    });
  });

  app.post('/api/saves/:saveId/jobs/:id/apply', async (req, reply) => {
    const { saveId, id } = req.params as { saveId: string; id: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const vacancy = (world.jobVacancies ?? []).find((v) => v.id === id);
      if (!vacancy) {
        return reply.code(404).send({ error: 'Job vacancy not found' });
      }
      if (vacancy.clubId === meta.userClubId) {
        return reply.code(400).send({ error: 'You already manage this club.' });
      }
      if (vacancy.status === 'CLOSED' || vacancy.status === 'REJECTED' || vacancy.status === 'ACCEPTED') {
        return reply.code(400).send({ error: 'This job vacancy is no longer accepting applications.' });
      }

      const club = world.clubs.find((c) => c.id === vacancy.clubId);
      if (!club) {
        return reply.code(404).send({ error: 'Target club not found' });
      }

      if (!vacancy.interviewQuestions || vacancy.interviewQuestions.length === 0) {
        const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
        const rng = createRng(world.seed + daySalt * 19 + id.length * 11);
        vacancy.interviewQuestions = buildJobInterview(vacancy, club, world.managerState, rng);
      }
      if (vacancy.status === 'OPEN' || vacancy.status === 'APPLIED') {
        vacancy.status = 'INTERVIEWING';
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const userRep = estimateManagerReputation(world, meta.userClubId);

      return {
        ok: true,
        vacancy: enrichVacancy(vacancy, world, userRep, meta.userClubId),
        questions: vacancy.interviewQuestions,
      };
    });
  });

  app.post('/api/saves/:saveId/jobs/:id/interview', async (req, reply) => {
    const { saveId, id } = req.params as { saveId: string; id: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = interviewBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid interview answers payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const vacancy = (world.jobVacancies ?? []).find((v) => v.id === id);
      if (!vacancy) {
        return reply.code(404).send({ error: 'Job vacancy not found' });
      }
      if (vacancy.status !== 'INTERVIEWING' || !vacancy.interviewQuestions?.length) {
        return reply.code(400).send({ error: 'You must apply and start the interview before submitting answers.' });
      }

      const evaluation = evaluateJobInterview(
        vacancy,
        parsed.data.answers,
        world.managerState,
        world.currentDate,
      );

      persistWorldChanges(config.dataDir, safeSaveId, world);
      const userRep = estimateManagerReputation(world, meta.userClubId);

      return {
        ok: true,
        score: evaluation.score,
        passed: evaluation.passed,
        feedback: evaluation.feedback,
        vacancy: enrichVacancy(evaluation.vacancy, world, userRep, meta.userClubId),
      };
    });
  });

  app.post('/api/saves/:saveId/jobs/:id/accept', async (req, reply) => {
    const { saveId, id } = req.params as { saveId: string; id: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const vacancy = (world.jobVacancies ?? []).find((v) => v.id === id);
      if (!vacancy) {
        return reply.code(404).send({ error: 'Job vacancy not found' });
      }
      if (vacancy.status !== 'OFFERED') {
        return reply.code(400).send({ error: 'You do not have an active job offer for this vacancy.' });
      }
      if (vacancy.clubId === meta.userClubId) {
        return reply.code(400).send({ error: 'You already manage this club.' });
      }

      const reason = world.managerState?.status === 'SACKED' ? 'SACKED' : 'SWITCHED';
      const switched = switchUserClub(world, vacancy.id, world.currentDate, reason, meta.userClubId);
      if (switched.error || !switched.newClubId) {
        return reply.code(400).send({ error: switched.error ?? 'Could not switch clubs.' });
      }

      const newClub = world.clubs.find((c) => c.id === switched.newClubId)!;
      if (!world.tactics[newClub.id]) {
        const clubSquad = world.players.filter((p) => p.clubId === newClub.id);
        world.tactics[newClub.id] = createDefaultTactic(newClub.id, clubSquad);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world, { userClubId: newClub.id });

      const now = Date.now();
      metaDb.db
        .update(metaSchema.saves)
        .set({
          userClubId: newClub.id,
          clubName: newClub.name,
          seasonYear: world.seasonYear,
          currentDate: world.currentDate,
          updatedAt: now,
          lastPlayedAt: now,
        })
        .where(eq(metaSchema.saves.id, safeSaveId))
        .run();

      await createCheckpoint(
        config.dataDir,
        safeSaveId,
        `Joined ${newClub.name}`,
        'autosave',
      );

      options.onSaveMutated?.(safeSaveId);

      return {
        ok: true,
        userClubId: newClub.id,
        clubSlotKey: newClub.slotKey,
        club: newClub,
        managerState: world.managerState,
        historyEntry: switched.historyEntry,
      };
    });
  });

  app.post('/api/saves/:saveId/jobs/resign', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }
      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const currentClub = world.clubs.find((c) => c.id === meta.userClubId);

      world.managerState ??= createDefaultManagerState();
      world.managerHistory ??= [];

      const daySalt = Math.max(0, diffIsoDays(`${world.seasonYear}-01-01`, world.currentDate));
      const rng = createRng(world.seed + daySalt * 43 + 9901);

      if (world.managerState.status !== 'SACKED') {
        const career = world.managerState.careerRecord;
        const openHistory = world.managerHistory.find((h) => h.endDate === null);
        if (openHistory) {
          openHistory.endDate = world.currentDate;
          openHistory.reason = 'RESIGNED';
          openHistory.played = career.played;
          openHistory.won = career.won;
          openHistory.drawn = career.drawn;
          openHistory.lost = career.lost;
        } else if (currentClub) {
          world.managerHistory.push({
            id: `hist-${currentClub.id}-${world.currentDate}-resign-${world.managerHistory.length + 1}`,
            clubId: currentClub.id,
            clubName: currentClub.name,
            leagueId: currentClub.leagueId,
            startDate: `${world.seasonYear}-07-01`,
            endDate: world.currentDate,
            reason: 'RESIGNED',
            played: career.played,
            won: career.won,
            drawn: career.drawn,
            lost: career.lost,
          });
        }

        world.managerState = {
          ...world.managerState,
          status: 'SACKED',
          sackReason: 'RESIGNED',
          ultimatum: null,
        };

        const msgId = `inbox-manager-resigned-${world.currentDate}-${meta.userClubId}`;
        if (!world.inbox.some((m) => m.id === msgId)) {
          world.inbox.unshift({
            id: msgId,
            date: world.currentDate,
            category: 'BOARD',
            subject: `Resigned from ${currentClub?.name ?? 'Club'}`,
            body: `You have voluntarily stepped down as manager of ${currentClub?.name ?? 'your club'}. Visit the Job Market to apply for your next opportunity.`,
            sender: 'Club Chairman',
            read: false,
            mandatoryAction: false,
            relatedClubId: meta.userClubId,
          });
        }
      }

      ensureVacanciesForUnemployed(world, world.currentDate, rng, meta.userClubId);
      persistWorldChanges(config.dataDir, safeSaveId, world);
      options.onSaveMutated?.(safeSaveId);

      const userRep = estimateManagerReputation(world, meta.userClubId);
      const vacancies = (world.jobVacancies ?? [])
        .filter((v) => v.status !== 'CLOSED' && v.status !== 'ACCEPTED')
        .map((v) => enrichVacancy(v, world, userRep, meta.userClubId));

      return {
        ok: true,
        managerState: world.managerState,
        vacancies,
      };
    });
  });
}
