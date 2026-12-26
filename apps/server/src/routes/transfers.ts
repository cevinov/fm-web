import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  FREE_AGENT_CLUB_ID,
  POSITION_CODES,
  calculatePlayerValuation,
  computeClubWeeklyWageCommitUsd,
  computeFairWeeklyWageUsd,
  computeFfpStatus,
  computeReservedTransferBudgetUsd,
  createRng,
  createTransferOffer,
  diffIsoDays,
  executeLoanActivation,
  executeTransfer,
  generateOffersForListedPlayer,
  getTransferWindowStatus,
  isBosmanEligible,
  recallLoanPlayer,
  respondToTransferOffer,
  startContractNegotiation,
  submitContractOffer,
  withdrawContractNegotiation,
  type Club,
  type ContractTermsProposal,
  type Player,
  type PositionCode,
  type SeededRng,
  type TransferOfferStatus,
  type WorldSnapshot,
} from '@fm-web/engine';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { assertSafeId } from '../db/paths.js';
import { getSaveMetaState, loadWorldSnapshot, persistWorldChanges } from '../db/save-db.js';
import { saveDbExists, withSaveLock } from '../db/save-queries.js';
import { stripAndMaskPlayerForApi } from './masking.js';

const AGREED_PLAYING_TIME_VALUES = [
  'STAR_PLAYER',
  'IMPORTANT_PLAYER',
  'REGULAR_STARTER',
  'SQUAD_PLAYER',
  'IMPACT_SUB',
  'FRINGE_PLAYER',
  'YOUTH_PROSPECT',
] as const;

const agreedPlayingTimeSchema = z.enum(AGREED_PLAYING_TIME_VALUES);

const positionCodeSchema = z.enum(POSITION_CODES as unknown as [PositionCode, ...PositionCode[]]);

const optionalNumber = (schema: z.ZodNumber) =>
  z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : Number(v)),
    schema.optional(),
  );

const searchQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  position: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : String(v).toUpperCase()),
    positionCodeSchema.optional(),
  ),
  minAge: optionalNumber(z.number().int().min(14).max(55)),
  maxAge: optionalNumber(z.number().int().min(14).max(55)),
  maxValueUsd: optionalNumber(z.number().min(0).max(2_000_000_000)),
  minCa: optionalNumber(z.number().int().min(1).max(200)),
  maxCa: optionalNumber(z.number().int().min(1).max(200)),
  leagueId: z.string().trim().max(80).optional(),
  filter: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? 'ALL' : v),
    z.enum(['ALL', 'FREE_AGENTS', 'BOSMAN', 'TRANSFER_LISTED', 'LOAN_LISTED', 'SHORTLIST']),
  ),
  expiringSoon: z.enum(['true', 'false']).optional(),
  excludeOwnClub: z.enum(['true', 'false']).optional(),
  sort: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? 'value_desc' : v),
    z.enum([
      'value_desc',
      'value_asc',
      'ca_desc',
      'ca_asc',
      'age_asc',
      'age_desc',
      'wage_asc',
      'wage_desc',
      'expiry_asc',
    ]),
  ),
  page: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? 1 : Number(v)),
    z.number().int().min(1).max(10_000),
  ),
  pageSize: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? 25 : Number(v)),
    z.number().int().min(1).max(100),
  ),
});

const installmentsSchema = z
  .object({
    amountUsd: z.number().finite().min(0).max(1_000_000_000),
    months: z.union([z.literal(12), z.literal(24), z.literal(36)]),
  })
  .nullable()
  .optional();

const bonusesSchema = z
  .object({
    afterAppearances: z
      .object({
        count: z.number().int().min(1).max(200),
        amountUsd: z.number().finite().min(0).max(500_000_000),
      })
      .optional(),
    afterGoals: z
      .object({
        count: z.number().int().min(1).max(200),
        amountUsd: z.number().finite().min(0).max(500_000_000),
      })
      .optional(),
  })
  .optional();

const createTransferOfferSchema = z.object({
  playerId: z.string().trim().min(1).max(128),
  offerType: z.enum(['PERMANENT', 'LOAN']),
  upfrontFeeUsd: z.number().finite().min(0).max(1_000_000_000).optional().default(0),
  installments: installmentsSchema,
  bonuses: bonusesSchema,
  sellOnPct: z.number().int().min(0).max(25).optional().default(0),
  loanWageSplitPct: z.number().int().min(0).max(100).nullable().optional(),
  monthlyLoanFeeUsd: z.number().finite().min(0).max(50_000_000).nullable().optional(),
  optionalBuyFeeUsd: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  mandatoryBuyFeeUsd: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  loanEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  proposedPlayingTime: agreedPlayingTimeSchema.optional(),
});

const respondTransferOfferSchema = z.object({
  action: z.enum(['ACCEPT', 'COUNTER', 'REJECT', 'WITHDRAW', 'DEFER']),
  upfrontFeeUsd: z.number().finite().min(0).max(1_000_000_000).optional(),
  installments: installmentsSchema,
  bonuses: bonusesSchema,
  sellOnPct: z.number().int().min(0).max(25).optional(),
  loanWageSplitPct: z.number().int().min(0).max(100).nullable().optional(),
  monthlyLoanFeeUsd: z.number().finite().min(0).max(50_000_000).nullable().optional(),
  optionalBuyFeeUsd: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  mandatoryBuyFeeUsd: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  proposedPlayingTime: agreedPlayingTimeSchema.optional(),
});

const updatePlayerTransferStatusSchema = z.object({
  transferStatus: z.enum(['NONE', 'TRANSFER_LISTED', 'LOAN_LISTED', 'NOT_FOR_SALE']),
  askingPriceUsd: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  offerToClubs: z.boolean().optional().default(false),
});

const exerciseBuySchema = z.object({
  proposedPlayingTime: agreedPlayingTimeSchema.optional(),
});

const startContractSchema = z.object({
  playerId: z.string().trim().min(1).max(128),
  negotiationType: z.enum(['TRANSFER', 'FREE_AGENT', 'BOSMAN', 'RENEWAL']),
  linkedOfferId: z.string().trim().min(1).max(160).nullable().optional(),
  linkedLoanId: z.string().trim().min(1).max(160).nullable().optional(),
  proposedPlayingTime: agreedPlayingTimeSchema.optional(),
});

const submitContractOfferSchema = z.object({
  wageWeeklyUsd: z.number().finite().min(500).max(10_000_000),
  contractYears: z.number().int().min(1).max(5),
  agreedPlayingTime: agreedPlayingTimeSchema,
  appearanceBonusUsd: z.number().finite().min(0).max(5_000_000).optional().default(0),
  goalBonusUsd: z.number().finite().min(0).max(5_000_000).optional().default(0),
  cleanSheetBonusUsd: z.number().finite().min(0).max(5_000_000).optional().default(0),
  releaseClauseUsd: z.number().finite().min(0).max(2_000_000_000).nullable().optional().default(null),
  signingBonusUsd: z.number().finite().min(0).max(500_000_000).optional().default(0),
});

const ACTIVE_OFFER_STATUSES: ReadonlySet<TransferOfferStatus> = new Set([
  'NEGOTIATING',
  'COUNTERED',
  'ACCEPTED',
  'CONTRACT_STAGE',
]);

function createActionRng(world: WorldSnapshot, key: string): SeededRng {
  let h = (2166136261 ^ (world.seed >>> 0)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return createRng(h === 0 ? 1 : h);
}

function getClubNationCode(world: WorldSnapshot, club: Club | undefined): string {
  if (!club) return 'ENG';
  const nation = world.nations.find((n) => n.id === club.nationId);
  if (nation?.code) return nation.code;
  const cleaned = club.nationId.replace(/^nation-/i, '').toUpperCase();
  return cleaned.length === 3 ? cleaned : 'ENG';
}

function clearOfferInboxMandatoryAction(
  world: WorldSnapshot,
  offerId: string,
  markRead: boolean,
): void {
  for (const msg of world.inbox) {
    if (msg.relatedOfferId === offerId) {
      msg.mandatoryAction = false;
      if (markRead) {
        msg.read = true;
      }
    }
  }
}

function closeCompetingOffersForPlayer(
  world: WorldSnapshot,
  winningOfferId: string,
  playerId: string,
  userClubId: string,
  closeRenewals: boolean,
): void {
  for (const other of world.transferOffers ?? []) {
    if (
      other.id !== winningOfferId &&
      other.playerId === playerId &&
      ACTIVE_OFFER_STATUSES.has(other.status)
    ) {
      other.status = 'REJECTED';
      clearOfferInboxMandatoryAction(world, other.id, true);
    }
  }
  if (closeRenewals) {
    for (const neg of world.contractNegotiations ?? []) {
      if (
        neg.clubId === userClubId &&
        neg.playerId === playerId &&
        (neg.status === 'OPEN' || neg.status === 'COUNTERED')
      ) {
        neg.status = 'WITHDRAWN';
      }
    }
  }
}

function buildAiBuyerContractTerms(player: Player, buyerClub: Club): ContractTermsProposal {
  const fairWage = computeFairWeeklyWageUsd(player, buyerClub.reputation);
  const years = player.age <= 24 ? 4 : player.age <= 29 ? 3 : 2;
  return {
    wageWeeklyUsd: Math.max(1_500, fairWage),
    contractYears: years,
    agreedPlayingTime: player.agreedPlayingTime,
    appearanceBonusUsd: Math.max(0, player.appearanceBonusUsd ?? 0),
    goalBonusUsd: Math.max(0, player.goalBonusUsd ?? 0),
    cleanSheetBonusUsd: Math.max(0, player.cleanSheetBonusUsd ?? 0),
    releaseClauseUsd: null,
    signingBonusUsd: 0,
  };
}

/**
 * Registers Milestone 2 Transfers, Loans, Shortlist, and Agent Contract Negotiation REST routes.
 */
export function registerTransferRoutes(
  app: FastifyInstance,
  _metaDb: MetaDb,
  config: ServerConfig,
): void {
  // 1. Player Search (across all clubs + Free Agents)
  app.get('/api/saves/:saveId/transfers/search', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const parsed = searchQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid search parameters',
        issues: parsed.error.issues,
      });
    }

    const q = parsed.data;
    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const userClubId = meta.userClubId;

    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const leagueMap = new Map(world.leagues.map((l) => [l.id, l]));
    const nationMap = new Map(world.nations.map((n) => [n.id, n]));
    const shortlistSet = new Set(
      (world.shortlist ?? []).filter((s) => s.clubId === userClubId).map((s) => s.playerId),
    );
    const pendingSet = new Set(
      (world.pendingTransfers ?? []).filter((pt) => pt.status === 'PENDING').map((pt) => pt.playerId),
    );

    const searchLower = q.q ? q.q.toLowerCase() : '';
    const excludeOwn =
      q.excludeOwnClub !== undefined ? q.excludeOwnClub === 'true' : q.filter !== 'SHORTLIST';

    const filtered: Player[] = [];
    for (const p of world.players) {
      if (excludeOwn && p.clubId === userClubId) continue;

      if (q.filter === 'FREE_AGENTS' && p.clubId !== FREE_AGENT_CLUB_ID) continue;
      if (
        q.filter === 'BOSMAN' &&
        !isBosmanEligible(p, world.currentDate, world.pendingTransfers)
      ) {
        continue;
      }
      if (q.filter === 'TRANSFER_LISTED' && p.transferStatus !== 'TRANSFER_LISTED') continue;
      if (q.filter === 'LOAN_LISTED' && p.transferStatus !== 'LOAN_LISTED') continue;
      if (q.filter === 'SHORTLIST' && !shortlistSet.has(p.id)) continue;

      if (q.expiringSoon === 'true') {
        if (p.clubId === FREE_AGENT_CLUB_ID || !p.contractExpiry) continue;
        const daysLeft = diffIsoDays(world.currentDate, p.contractExpiry);
        if (!Number.isFinite(daysLeft) || daysLeft < 0 || daysLeft > 183) continue;
      }

      if (q.position) {
        const posRating = p.positions[q.position] ?? 0;
        if (p.primaryPosition !== q.position && posRating < 15) continue;
      }

      if (q.minAge !== undefined && p.age < q.minAge) continue;
      if (q.maxAge !== undefined && p.age > q.maxAge) continue;
      if (q.minCa !== undefined && p.hidden.ca < q.minCa) continue;
      if (q.maxCa !== undefined && p.hidden.ca > q.maxCa) continue;
      if (q.maxValueUsd !== undefined && p.marketValueUsd > q.maxValueUsd) continue;

      const club = clubMap.get(p.clubId);
      if (q.leagueId && club?.leagueId !== q.leagueId) continue;

      if (searchLower) {
        const nameHit =
          p.name.toLowerCase().includes(searchLower) ||
          p.shortName.toLowerCase().includes(searchLower) ||
          p.nationality.toLowerCase().includes(searchLower) ||
          (club?.name.toLowerCase().includes(searchLower) ?? false);
        if (!nameHit) continue;
      }

      filtered.push(p);
    }

    filtered.sort((a, b) => {
      switch (q.sort) {
        case 'value_asc':
          return a.marketValueUsd - b.marketValueUsd || a.id.localeCompare(b.id);
        case 'ca_desc':
          return b.hidden.ca - a.hidden.ca || a.id.localeCompare(b.id);
        case 'ca_asc':
          return a.hidden.ca - b.hidden.ca || a.id.localeCompare(b.id);
        case 'age_asc':
          return a.age - b.age || b.hidden.ca - a.hidden.ca;
        case 'age_desc':
          return b.age - a.age || b.hidden.ca - a.hidden.ca;
        case 'wage_asc':
          return a.wageWeeklyUsd - b.wageWeeklyUsd || a.id.localeCompare(b.id);
        case 'wage_desc':
          return b.wageWeeklyUsd - a.wageWeeklyUsd || a.id.localeCompare(b.id);
        case 'expiry_asc':
          return (a.contractExpiry || '9999-12-31').localeCompare(b.contractExpiry || '9999-12-31');
        case 'value_desc':
        default:
          return b.marketValueUsd - a.marketValueUsd || b.hidden.ca - a.hidden.ca;
      }
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / q.pageSize));
    const page = Math.min(q.page, totalPages);
    const startIdx = (page - 1) * q.pageSize;
    const slice = filtered.slice(startIdx, startIdx + q.pageSize);

    const players = slice.map((p) => {
      const club = clubMap.get(p.clubId);
      const league = club ? leagueMap.get(club.leagueId) : undefined;
      const nation = club ? nationMap.get(club.nationId) : undefined;
      const masked = stripAndMaskPlayerForApi(world, userClubId, p);
      return {
        ...masked,
        clubName: p.clubId === FREE_AGENT_CLUB_ID ? 'Free Agent' : (club?.name ?? p.clubId),
        clubShortName: p.clubId === FREE_AGENT_CLUB_ID ? 'FA' : (club?.shortName ?? 'CLB'),
        leagueId: club?.leagueId ?? null,
        leagueName: p.clubId === FREE_AGENT_CLUB_ID ? 'Free Agents' : (league?.name ?? 'International'),
        nationCode: nation?.code ?? null,
        valuation: calculatePlayerValuation(p, club, world.currentDate),
        isFreeAgent: p.clubId === FREE_AGENT_CLUB_ID,
        isBosmanEligible: isBosmanEligible(p, world.currentDate, world.pendingTransfers),
        isShortlisted: shortlistSet.has(p.id),
        hasPendingTransfer: pendingSet.has(p.id),
      };
    });

    return {
      players,
      total,
      page,
      pageSize: q.pageSize,
      totalPages,
      currentDate: world.currentDate,
      revealAttributes: Boolean(world.revealAttributes),
    };
  });

  // 2. Transfers Hub (window status, active offers, negotiations, loans, pending, shortlist, history)
  app.get('/api/saves/:saveId/transfers/hub', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);
    if (!saveDbExists(config.dataDir, safeSaveId)) {
      return reply.code(404).send({ error: 'Save not found' });
    }

    const meta = getSaveMetaState(config.dataDir, safeSaveId);
    const world = loadWorldSnapshot(config.dataDir, safeSaveId);
    const userClubId = meta.userClubId;
    const userClub = world.clubs.find((c) => c.id === userClubId);
    if (!userClub) {
      return reply.code(404).send({ error: 'User club not found in save' });
    }

    const clubMap = new Map(world.clubs.map((c) => [c.id, c]));
    const playerMap = new Map(world.players.map((p) => [p.id, p]));
    const nationCode = getClubNationCode(world, userClub);
    const transferWindow = getTransferWindowStatus(nationCode, world.currentDate, world.seasonYear);
    const ffp = computeFfpStatus(world, userClubId);

    const reservedTransferBudgetUsd = computeReservedTransferBudgetUsd(
      userClubId,
      world.transferOffers ?? [],
      world.pendingTransfers ?? [],
    );
    const committedWeeklyWagesUsd = computeClubWeeklyWageCommitUsd(world, userClubId);

    const enrichOffer = (offer: NonNullable<WorldSnapshot['transferOffers']>[number]) => {
      const player = playerMap.get(offer.playerId);
      const fromClub = clubMap.get(offer.fromClubId);
      const toClub = clubMap.get(offer.toClubId);
      return {
        ...offer,
        playerName: player?.name ?? offer.playerId,
        playerShortName: player?.shortName ?? offer.playerId,
        playerPosition: player?.primaryPosition ?? 'MC',
        playerAge: player?.age ?? 24,
        playerCa: player?.hidden.ca ?? 100,
        fromClubName: fromClub?.name ?? offer.fromClubId,
        toClubName: toClub?.name ?? offer.toClubId,
      };
    };

    const allOffers = world.transferOffers ?? [];
    const outgoingOffers = allOffers
      .filter((o) => o.fromClubId === userClubId)
      .map(enrichOffer)
      .reverse();
    const incomingOffers = allOffers
      .filter((o) => o.toClubId === userClubId)
      .map(enrichOffer)
      .reverse();

    const contractNegotiations = (world.contractNegotiations ?? [])
      .filter((n) => n.clubId === userClubId)
      .map((n) => {
        const player = playerMap.get(n.playerId);
        const club = player ? clubMap.get(player.clubId) : undefined;
        return {
          ...n,
          playerName: player?.name ?? n.playerId,
          playerShortName: player?.shortName ?? n.playerId,
          playerPosition: player?.primaryPosition ?? 'MC',
          playerClubName:
            player?.clubId === FREE_AGENT_CLUB_ID
              ? 'Free Agent'
              : (club?.name ?? player?.clubId ?? ''),
        };
      })
      .reverse();

    const activeLoans = (world.activeLoans ?? [])
      .filter(
        (l) =>
          l.status === 'ACTIVE' &&
          (l.borrowingClubId === userClubId || l.parentClubId === userClubId),
      )
      .map((l) => {
        const player = playerMap.get(l.playerId);
        return {
          ...l,
          direction: l.borrowingClubId === userClubId ? ('IN' as const) : ('OUT' as const),
          playerName: player?.name ?? l.playerId,
          playerShortName: player?.shortName ?? l.playerId,
          playerPosition: player?.primaryPosition ?? 'MC',
          playerAge: player?.age ?? 22,
          playerCa: player?.hidden.ca ?? 100,
          parentClubName: clubMap.get(l.parentClubId)?.name ?? l.parentClubId,
          borrowingClubName: clubMap.get(l.borrowingClubId)?.name ?? l.borrowingClubId,
        };
      });

    const pendingTransfers = (world.pendingTransfers ?? [])
      .filter(
        (pt) =>
          pt.status === 'PENDING' && (pt.toClubId === userClubId || pt.fromClubId === userClubId),
      )
      .map((pt) => {
        const player = playerMap.get(pt.playerId);
        return {
          ...pt,
          direction: pt.toClubId === userClubId ? ('IN' as const) : ('OUT' as const),
          playerName: player?.name ?? pt.playerId,
          playerShortName: player?.shortName ?? pt.playerId,
          playerPosition: player?.primaryPosition ?? 'MC',
          fromClubName:
            pt.fromClubId === FREE_AGENT_CLUB_ID
              ? 'Free Agent'
              : (clubMap.get(pt.fromClubId)?.name ?? pt.fromClubId),
          toClubName: clubMap.get(pt.toClubId)?.name ?? pt.toClubId,
        };
      });

    const shortlist = (world.shortlist ?? [])
      .filter((s) => s.clubId === userClubId)
      .map((entry) => {
        const player = playerMap.get(entry.playerId);
        const club = player ? clubMap.get(player.clubId) : undefined;
        return {
          ...entry,
          player: player ?? null,
          clubName:
            player?.clubId === FREE_AGENT_CLUB_ID
              ? 'Free Agent'
              : (club?.name ?? player?.clubId ?? ''),
          isFreeAgent: player?.clubId === FREE_AGENT_CLUB_ID,
          isBosmanEligible: player
            ? isBosmanEligible(player, world.currentDate, world.pendingTransfers)
            : false,
          valuation: player ? calculatePlayerValuation(player, club, world.currentDate) : null,
        };
      });

    const transferHistory = [...(world.transferHistory ?? [])]
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      .slice(0, 200);

    const expiringSquadPlayers = world.players
      .filter((p) => {
        const ownedByUser =
          (p.clubId === userClubId && !p.loanInfo) || p.loanInfo?.parentClubId === userClubId;
        if (!ownedByUser || !p.contractExpiry) return false;
        const daysLeft = diffIsoDays(world.currentDate, p.contractExpiry);
        return Number.isFinite(daysLeft) && daysLeft >= 0 && daysLeft <= 183;
      })
      .sort((a, b) => b.hidden.ca - a.hidden.ca);

    const activeTransferAlertsCount =
      incomingOffers.filter((o) => o.status === 'NEGOTIATING' || o.status === 'COUNTERED').length +
      outgoingOffers.filter((o) => o.status === 'COUNTERED' || o.status === 'CONTRACT_STAGE').length +
      contractNegotiations.filter((n) => n.status === 'OPEN' || n.status === 'COUNTERED').length;

    return {
      userClubId,
      seasonYear: world.seasonYear,
      currentDate: world.currentDate,
      transferWindow,
      ffp,
      finances: {
        balanceUsd: Math.round(userClub.balanceUsd),
        transferBudgetUsd: Math.round(userClub.transferBudgetUsd),
        reservedTransferBudgetUsd,
        availableTransferBudgetUsd: Math.max(0, Math.round(userClub.transferBudgetUsd) - reservedTransferBudgetUsd),
        wageBudgetWeeklyUsd: Math.round(userClub.wageBudgetWeeklyUsd),
        committedWeeklyWagesUsd,
        availableWeeklyWagesUsd: Math.round(userClub.wageBudgetWeeklyUsd) - committedWeeklyWagesUsd,
      },
      outgoingOffers,
      incomingOffers,
      contractNegotiations,
      activeLoans,
      pendingTransfers,
      shortlist,
      transferHistory,
      expiringSquadPlayers,
      activeTransferAlertsCount,
    };
  });

  // 3. Submit Transfer / Loan Offer (or trigger release clause)
  app.post('/api/saves/:saveId/transfers/offers', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = createTransferOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid transfer offer payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot conduct transfer business while dismissed by the Board.',
        });
      }

      const body = parsed.data;
      const ffp = computeFfpStatus(world, userClubId);
      const isPaidLoan =
        body.offerType === 'LOAN' &&
        ((body.monthlyLoanFeeUsd ?? 0) > 0 || (body.upfrontFeeUsd ?? 0) > 0);
      if (ffp.status === 'EMBARGO' && (body.offerType === 'PERMANENT' || isPaidLoan)) {
        return reply.code(400).send({
          error:
            'FFP Transfer Embargo active: new cash transfer bids and paid loans are blocked until finances return to compliance. You may still sell players, sign Free Agents, or arrange $0-fee loans.',
          code: 'FFP_EMBARGO',
          ffp,
        });
      }

      const rng = createActionRng(
        world,
        `offer:${world.currentDate}:${userClubId}:${body.playerId}:${(world.transferOffers ?? []).length}`,
      );
      const res = createTransferOffer(
        world,
        {
          fromClubId: userClubId,
          playerId: body.playerId,
          offerType: body.offerType,
          upfrontFeeUsd: body.upfrontFeeUsd,
          installments: body.installments ?? null,
          bonuses: body.bonuses,
          sellOnPct: body.sellOnPct,
          loanWageSplitPct: body.loanWageSplitPct ?? null,
          monthlyLoanFeeUsd: body.monthlyLoanFeeUsd ?? null,
          optionalBuyFeeUsd: body.optionalBuyFeeUsd ?? null,
          mandatoryBuyFeeUsd: body.mandatoryBuyFeeUsd ?? null,
          loanEndDate: body.loanEndDate ?? null,
          proposedPlayingTime: body.proposedPlayingTime,
          actor: 'USER',
        },
        rng,
      );

      if (res.error) {
        return reply.code(400).send({ error: res.error, offer: res.offer });
      }

      let completedLoan = null;
      let pendingTransfer = null;
      if (res.immediateLoanAccepted && res.offer.offerType === 'LOAN') {
        const loanRes = executeLoanActivation(world, {
          playerId: res.offer.playerId,
          borrowingClubId: res.offer.fromClubId,
          parentClubId: res.offer.toClubId,
          startDate: world.currentDate,
          endDate: res.offer.loanEndDate ?? undefined,
          wageSplitPct: res.offer.loanWageSplitPct ?? 100,
          monthlyFeeUsd: res.offer.monthlyLoanFeeUsd ?? 0,
          optionalBuyFeeUsd: res.offer.optionalBuyFeeUsd,
          mandatoryBuyFeeUsd: res.offer.mandatoryBuyFeeUsd,
          linkedOfferId: res.offer.id,
          userClubId,
        });
        completedLoan = loanRes.loan;
        pendingTransfer = loanRes.pendingTransfer ?? null;
        closeCompetingOffersForPlayer(world, res.offer.id, res.offer.playerId, userClubId, false);
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return reply.code(201).send({
        offer: res.offer,
        immediateLoanAccepted: res.immediateLoanAccepted ?? false,
        completedLoan,
        pendingTransfer,
      });
    });
  });

  // 4. Respond to Transfer / Loan Offer (accept, counter, reject, defer, withdraw)
  app.post('/api/saves/:saveId/transfers/offers/:offerId/respond', async (req, reply) => {
    const { saveId, offerId } = req.params as { saveId: string; offerId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = respondTransferOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid offer response payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot respond to transfer offers while dismissed by the Board.',
        });
      }

      const existing = (world.transferOffers ?? []).find((o) => o.id === offerId);
      if (!existing) {
        return reply.code(404).send({ error: 'Transfer offer not found' });
      }
      if (existing.fromClubId !== userClubId && existing.toClubId !== userClubId) {
        return reply.code(403).send({ error: 'You do not have permission to respond to this offer.' });
      }

      const body = parsed.data;
      const userIsBuyer = existing.fromClubId === userClubId;

      if (!userIsBuyer && body.action === 'WITHDRAW') {
        return reply.code(400).send({
          error: 'Cannot withdraw an incoming transfer offer; use REJECT to decline the bid.',
        });
      }

      // Re-validate player ownership & availability before accepting or countering an open offer
      if (
        (body.action === 'ACCEPT' || body.action === 'COUNTER') &&
        (existing.status === 'NEGOTIATING' || existing.status === 'COUNTERED')
      ) {
        const player = world.players.find((p) => p.id === existing.playerId);
        const hasPending = (world.pendingTransfers ?? []).some(
          (pt) => pt.playerId === existing.playerId && pt.status === 'PENDING',
        );
        let staleReason: string | null = null;
        if (!player) {
          staleReason = 'Transfer offer expired because the target player could not be found.';
        } else if (player.clubId !== existing.toClubId) {
          staleReason = `Transfer offer expired because ${player.shortName} is no longer at the selling club.`;
        } else if (player.loanInfo) {
          staleReason = `Transfer offer expired because ${player.shortName} is currently out on loan.`;
        } else if (hasPending) {
          staleReason = `Transfer offer expired because ${player.shortName} already has a pending transfer agreed.`;
        }

        if (staleReason) {
          existing.status = 'EXPIRED';
          existing.negotiationLog.push({
            round: existing.round,
            actor: 'AI',
            action: 'EXPIRED',
            summary: staleReason,
            date: world.currentDate,
          });
          clearOfferInboxMandatoryAction(world, existing.id, true);
          for (const neg of world.contractNegotiations ?? []) {
            if (
              neg.linkedOfferId === existing.id &&
              (neg.status === 'OPEN' || neg.status === 'COUNTERED')
            ) {
              neg.status = 'EXPIRED';
            }
          }
          persistWorldChanges(config.dataDir, safeSaveId, world);
          return reply.code(400).send({ error: staleReason, offer: existing });
        }
      }

      // Enforce FFP Embargo when user is buying (accepting/countering cash transfer or paid loan)
      if (userIsBuyer && (body.action === 'ACCEPT' || body.action === 'COUNTER')) {
        const ffp = computeFfpStatus(world, userClubId);
        if (ffp.status === 'EMBARGO') {
          const effMonthly = body.monthlyLoanFeeUsd ?? existing.monthlyLoanFeeUsd ?? 0;
          const effUpfront = body.upfrontFeeUsd ?? existing.upfrontFeeUsd ?? 0;
          const isPaidLoan = existing.offerType === 'LOAN' && (effMonthly > 0 || effUpfront > 0);
          if (existing.offerType === 'PERMANENT' || isPaidLoan) {
            return reply.code(400).send({
              error:
                'FFP Transfer Embargo active: cash transfer bids and paid loans are blocked until finances recover.',
              code: 'FFP_EMBARGO',
              ffp,
            });
          }
        }
      }

      const rng = createActionRng(
        world,
        `respond:${world.currentDate}:${offerId}:${existing.round}:${body.action}`,
      );
      const res = respondToTransferOffer(world, offerId, 'USER', body, rng);
      if (res.error) {
        return reply.code(400).send({ error: res.error, offer: res.offer });
      }

      const isFinalState =
        body.action === 'ACCEPT' ||
        body.action === 'REJECT' ||
        body.action === 'WITHDRAW' ||
        res.offer.status === 'WALKED_AWAY';
      clearOfferInboxMandatoryAction(world, offerId, isFinalState);

      let completedTransfer = null;
      let completedLoan = null;
      let pendingTransfer = null;

      if (res.immediateLoanAccepted && res.offer.offerType === 'LOAN') {
        const loanRes = executeLoanActivation(world, {
          playerId: res.offer.playerId,
          borrowingClubId: res.offer.fromClubId,
          parentClubId: res.offer.toClubId,
          startDate: world.currentDate,
          endDate: res.offer.loanEndDate ?? undefined,
          wageSplitPct: res.offer.loanWageSplitPct ?? 100,
          monthlyFeeUsd: res.offer.monthlyLoanFeeUsd ?? 0,
          optionalBuyFeeUsd: res.offer.optionalBuyFeeUsd,
          mandatoryBuyFeeUsd: res.offer.mandatoryBuyFeeUsd,
          linkedOfferId: res.offer.id,
          userClubId,
        });
        completedLoan = loanRes.loan;
        pendingTransfer = loanRes.pendingTransfer ?? null;
        closeCompetingOffersForPlayer(world, res.offer.id, res.offer.playerId, userClubId, false);
      } else if (
        res.offer.offerType === 'PERMANENT' &&
        res.offer.status === 'ACCEPTED' &&
        res.offer.toClubId === userClubId
      ) {
        // Incoming AI bid accepted by user (or user counter accepted by AI buyer): execute sale cleanly
        const player = world.players.find((p) => p.id === res.offer.playerId);
        const buyerClub = world.clubs.find((c) => c.id === res.offer.fromClubId);
        if (player && buyerClub) {
          const contractTerms = buildAiBuyerContractTerms(player, buyerClub);
          const transferRes = executeTransfer(world, {
            playerId: res.offer.playerId,
            fromClubId: res.offer.toClubId,
            toClubId: res.offer.fromClubId,
            transferType: 'PERMANENT',
            upfrontFeeUsd: res.offer.upfrontFeeUsd,
            installments: res.offer.installments,
            bonuses: res.offer.bonuses,
            sellOnPct: res.offer.sellOnPct,
            contractTerms,
            linkedOfferId: res.offer.id,
            userClubId,
          });
          completedTransfer = transferRes.historyEntry;
          pendingTransfer = transferRes.pendingTransfer ?? null;

          // Close any other competing active offers or open renewal talks for this player
          closeCompetingOffersForPlayer(world, res.offer.id, res.offer.playerId, userClubId, true);
        }
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        offer: res.offer,
        immediateLoanAccepted: res.immediateLoanAccepted ?? false,
        completedTransfer,
        completedLoan,
        pendingTransfer,
        ffp: computeFfpStatus(world, userClubId),
      };
    });
  });

  // 5. Update own player's transfer status / asking price / Offer to Clubs
  app.put('/api/saves/:saveId/transfers/players/:playerId/status', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = updatePlayerTransferStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid player transfer status payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      const player = world.players.find((p) => p.id === playerId);
      if (!player) {
        return reply.code(404).send({ error: 'Player not found' });
      }
      if (player.clubId !== userClubId) {
        return reply.code(403).send({ error: 'You can only update transfer status for your own players.' });
      }
      if (player.loanInfo) {
        return reply.code(400).send({ error: 'Cannot change transfer status of a loaned-in player.' });
      }

      const body = parsed.data;
      const prevStatus = player.transferStatus ?? 'NONE';
      let nextStatus = body.transferStatus;
      if (body.offerToClubs && nextStatus !== 'TRANSFER_LISTED' && nextStatus !== 'LOAN_LISTED') {
        nextStatus = 'TRANSFER_LISTED';
      }

      player.transferStatus = nextStatus;
      if (body.askingPriceUsd !== undefined) {
        player.askingPriceUsd =
          body.askingPriceUsd !== null ? Math.round(body.askingPriceUsd) : null;
      }

      // Clean morale delta when newly transfer-listing an established squad player
      if (
        prevStatus !== 'TRANSFER_LISTED' &&
        nextStatus === 'TRANSFER_LISTED' &&
        (player.agreedPlayingTime === 'STAR_PLAYER' ||
          player.agreedPlayingTime === 'IMPORTANT_PLAYER' ||
          player.agreedPlayingTime === 'REGULAR_STARTER')
      ) {
        player.morale = Math.max(10, Math.round(player.morale - 3));
      }

      let generatedOffers: NonNullable<WorldSnapshot['transferOffers']> = [];
      let inboxItems: WorldSnapshot['inbox'] = [];
      if (body.offerToClubs) {
        const rng = createActionRng(
          world,
          `offer-to-clubs:${world.currentDate}:${player.id}:${(world.transferOffers ?? []).length}`,
        );
        const gen = generateOffersForListedPlayer(world, player.id, userClubId, rng);
        generatedOffers = gen.offers;
        inboxItems = gen.inboxItems;
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        player,
        generatedOffers,
        inboxItems,
      };
    });
  });

  // 6. Exercise Optional Buy Clause on an active incoming loan
  app.post('/api/saves/:saveId/transfers/loans/:loanId/exercise-buy', async (req, reply) => {
    const { saveId, loanId } = req.params as { saveId: string; loanId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = exerciseBuySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid loan buyout payload',
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot exercise loan buy options while dismissed by the Board.',
        });
      }

      const loan = (world.activeLoans ?? []).find((l) => l.id === loanId);
      if (!loan) {
        return reply.code(404).send({ error: 'Loan agreement not found' });
      }
      if (loan.borrowingClubId !== userClubId) {
        return reply.code(403).send({ error: 'Only the borrowing club can exercise a loan buy option.' });
      }
      if (loan.status !== 'ACTIVE' || !loan.optionalBuyFeeUsd || loan.optionalBuyFeeUsd <= 0) {
        return reply.code(400).send({ error: 'This loan does not have an active optional buy clause.' });
      }

      const ffp = computeFfpStatus(world, userClubId);
      if (ffp.status === 'EMBARGO') {
        return reply.code(400).send({
          error: 'FFP Transfer Embargo active: cannot exercise cash loan buyout clauses.',
          code: 'FFP_EMBARGO',
          ffp,
        });
      }

      const rng = createActionRng(
        world,
        `loan-buy:${world.currentDate}:${loanId}:${(world.contractNegotiations ?? []).length}`,
      );
      const res = startContractNegotiation(
        world,
        {
          playerId: loan.playerId,
          clubId: userClubId,
          negotiationType: 'TRANSFER',
          linkedLoanId: loan.id,
          proposedPlayingTime: parsed.data.proposedPlayingTime,
        },
        rng,
      );

      if (res.error || !res.negotiation) {
        return reply.code(400).send({ error: res.error ?? 'Could not open contract talks for loan buyout.' });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return reply.code(201).send({
        negotiation: res.negotiation,
        loan,
      });
    });
  });

  // 7. Recall loaned-out player during open transfer window
  app.post('/api/saves/:saveId/transfers/loans/:loanId/recall', async (req, reply) => {
    const { saveId, loanId } = req.params as { saveId: string; loanId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      const loan = (world.activeLoans ?? []).find((l) => l.id === loanId);
      if (!loan) {
        return reply.code(404).send({ error: 'Loan agreement not found' });
      }
      if (loan.parentClubId !== userClubId) {
        return reply.code(403).send({ error: 'Only the parent club can recall a loaned-out player.' });
      }

      const res = recallLoanPlayer(world, loanId, userClubId);
      if (res.error || !res.loan) {
        return reply.code(400).send({ error: res.error ?? 'Unable to recall player from loan.' });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return { ok: true, loan: res.loan };
    });
  });

  // 8a. Add player to Shortlist
  app.post('/api/saves/:saveId/transfers/shortlist/:playerId', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      const player = world.players.find((p) => p.id === playerId);
      if (!player) {
        return reply.code(404).send({ error: 'Player not found' });
      }
      if (player.clubId === userClubId && !player.loanInfo) {
        return reply.code(400).send({ error: 'Cannot shortlist a player already permanently at your club.' });
      }

      if (!world.shortlist) {
        world.shortlist = [];
      }
      let entry = world.shortlist.find(
        (s) => s.clubId === userClubId && s.playerId === playerId,
      );
      if (!entry) {
        entry = {
          clubId: userClubId,
          playerId,
          addedDate: world.currentDate,
        };
        world.shortlist.push(entry);
        persistWorldChanges(config.dataDir, safeSaveId, world);
      }

      const shortlistCount = world.shortlist.filter((s) => s.clubId === userClubId).length;
      return reply.code(201).send({ ok: true, entry, shortlistCount });
    });
  });

  // 8b. Remove player from Shortlist
  app.delete('/api/saves/:saveId/transfers/shortlist/:playerId', async (req, reply) => {
    const { saveId, playerId } = req.params as { saveId: string; playerId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      const beforeLen = (world.shortlist ?? []).length;
      world.shortlist = (world.shortlist ?? []).filter(
        (s) => !(s.clubId === userClubId && s.playerId === playerId),
      );
      const removed = world.shortlist.length < beforeLen;
      if (removed) {
        persistWorldChanges(config.dataDir, safeSaveId, world);
      }

      const shortlistCount = world.shortlist.filter((s) => s.clubId === userClubId).length;
      return { ok: true, removed, shortlistCount };
    });
  });

  // 9. Start Agent Contract Negotiation Room
  app.post('/api/saves/:saveId/contracts/start', async (req, reply) => {
    const { saveId } = req.params as { saveId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = startContractSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid contract negotiation payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot negotiate contracts while dismissed by the Board.',
        });
      }

      const body = parsed.data;

      // Under FFP EMBARGO, permanent cash transfers (and loan buyouts) are blocked,
      // while FREE_AGENT, BOSMAN, and own-squad RENEWAL remain permitted within wageBudgetWeeklyUsd.
      if (body.negotiationType === 'TRANSFER') {
        const ffp = computeFfpStatus(world, userClubId);
        if (ffp.status === 'EMBARGO') {
          return reply.code(400).send({
            error:
              'FFP Transfer Embargo active: permanent cash signings are blocked. Free Agents, Bosman pre-contracts, and own-squad renewals remain allowed.',
            code: 'FFP_EMBARGO',
            ffp,
          });
        }
      }

      const rng = createActionRng(
        world,
        `contract-start:${world.currentDate}:${userClubId}:${body.playerId}:${(world.contractNegotiations ?? []).length}`,
      );
      const res = startContractNegotiation(
        world,
        {
          playerId: body.playerId,
          clubId: userClubId,
          negotiationType: body.negotiationType,
          linkedOfferId: body.linkedOfferId ?? null,
          linkedLoanId: body.linkedLoanId ?? null,
          proposedPlayingTime: body.proposedPlayingTime,
        },
        rng,
      );

      if (res.error || !res.negotiation) {
        // Persist in case player disinterest collapsed a linked transfer offer and freed reserved budget
        if (body.linkedOfferId) {
          persistWorldChanges(config.dataDir, safeSaveId, world);
        }
        return reply.code(400).send({ error: res.error ?? 'Unable to start contract talks.' });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return reply.code(201).send({ negotiation: res.negotiation });
    });
  });

  // 10. Submit Live Contract Offer in Agent Contract Room
  app.post('/api/saves/:saveId/contracts/:negotiationId/offer', async (req, reply) => {
    const { saveId, negotiationId } = req.params as { saveId: string; negotiationId: string };
    const safeSaveId = assertSafeId(saveId);

    const parsed = submitContractOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid contract offer payload',
        issues: parsed.error.issues,
      });
    }

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      if (world.managerState?.status === 'SACKED') {
        return reply.code(400).send({
          error: 'You cannot finalize contracts while dismissed by the Board.',
        });
      }

      const existing = (world.contractNegotiations ?? []).find((n) => n.id === negotiationId);
      if (!existing) {
        return reply.code(404).send({ error: 'Contract negotiation not found' });
      }
      if (existing.clubId !== userClubId) {
        return reply.code(403).send({ error: 'You do not have permission to negotiate this contract.' });
      }

      // Re-validate player ownership & eligibility before submitting/signing a contract offer
      if (existing.status === 'OPEN' || existing.status === 'COUNTERED') {
        const targetPlayer = world.players.find((p) => p.id === existing.playerId);
        const hasPending = (world.pendingTransfers ?? []).some(
          (pt) => pt.playerId === existing.playerId && pt.status === 'PENDING',
        );
        let staleReason: string | null = null;

        if (!targetPlayer) {
          staleReason = 'Contract talks expired because the player could not be found.';
        } else if (existing.negotiationType === 'FREE_AGENT') {
          if (targetPlayer.clubId !== FREE_AGENT_CLUB_ID || hasPending) {
            staleReason = `Contract talks expired: ${targetPlayer.shortName} is no longer an unattached Free Agent.`;
          }
        } else if (existing.negotiationType === 'BOSMAN') {
          if (
            targetPlayer.clubId === userClubId ||
            Boolean(targetPlayer.loanInfo) ||
            !isBosmanEligible(targetPlayer, world.currentDate, world.pendingTransfers)
          ) {
            staleReason = `Contract talks expired: ${targetPlayer.shortName} is no longer eligible for a Bosman pre-contract.`;
          }
        } else if (existing.negotiationType === 'RENEWAL') {
          if (targetPlayer.clubId !== userClubId || Boolean(targetPlayer.loanInfo)) {
            staleReason = `Contract talks expired: ${targetPlayer.shortName} is no longer permanently contracted to your club.`;
          }
        } else {
          // TRANSFER: either linked offer or loan optional-buy exercise
          if (existing.linkedOfferId) {
            const linkedOffer = (world.transferOffers ?? []).find(
              (o) => o.id === existing.linkedOfferId,
            );
            if (
              !linkedOffer ||
              linkedOffer.status !== 'CONTRACT_STAGE' ||
              targetPlayer.clubId !== linkedOffer.toClubId ||
              Boolean(targetPlayer.loanInfo) ||
              hasPending
            ) {
              staleReason = `Contract talks expired: the transfer offer for ${targetPlayer.shortName} is no longer valid.`;
            }
          } else {
            const activeLoan = (world.activeLoans ?? []).find(
              (l) =>
                l.playerId === targetPlayer.id &&
                l.borrowingClubId === userClubId &&
                l.status === 'ACTIVE' &&
                (l.optionalBuyFeeUsd ?? 0) > 0,
            );
            if (!activeLoan || hasPending) {
              staleReason = `Contract talks expired: the loan buy option for ${targetPlayer.shortName} is no longer active.`;
            }
          }
        }

        if (staleReason) {
          existing.status = 'EXPIRED';
          existing.negotiationLog.push({
            round: existing.round,
            actor: 'AI',
            action: 'EXPIRED',
            summary: staleReason,
            date: world.currentDate,
          });
          if (existing.linkedOfferId) {
            const linkedOffer = (world.transferOffers ?? []).find(
              (o) => o.id === existing.linkedOfferId,
            );
            if (linkedOffer && ACTIVE_OFFER_STATUSES.has(linkedOffer.status)) {
              linkedOffer.status = 'EXPIRED';
              clearOfferInboxMandatoryAction(world, linkedOffer.id, true);
            }
          }
          persistWorldChanges(config.dataDir, safeSaveId, world);
          return reply.code(400).send({
            error: staleReason,
            negotiation: existing,
            signed: false,
          });
        }
      }

      if (existing.negotiationType === 'TRANSFER') {
        const ffp = computeFfpStatus(world, userClubId);
        if (ffp.status === 'EMBARGO') {
          return reply.code(400).send({
            error:
              'FFP Transfer Embargo active: permanent cash transfer signings cannot be finalized until finances recover.',
            code: 'FFP_EMBARGO',
            ffp,
          });
        }
      }

      const rng = createActionRng(
        world,
        `contract-offer:${world.currentDate}:${negotiationId}:${existing.round}:${existing.negotiationLog.length}`,
      );
      const res = submitContractOffer(world, negotiationId, parsed.data, rng);
      if (res.error) {
        return reply.code(400).send({
          error: res.error,
          negotiation: res.negotiation,
          signed: false,
        });
      }

      let completedTransfer = null;
      let pendingTransfer = null;
      const player = world.players.find((p) => p.id === res.negotiation.playerId) ?? null;

      if (res.signed && player) {
        const agreedTerms = res.negotiation.currentDemand;
        const userClub = world.clubs.find((c) => c.id === userClubId)!;

        if (res.negotiation.negotiationType === 'RENEWAL') {
          const years = Math.max(1, Math.min(5, Math.round(agreedTerms.contractYears)));
          player.wageWeeklyUsd = Math.max(500, Math.round(agreedTerms.wageWeeklyUsd));
          player.contractExpiry = `${world.seasonYear + years}-06-30`;
          player.agreedPlayingTime = agreedTerms.agreedPlayingTime;
          player.appearanceBonusUsd = Math.max(0, Math.round(agreedTerms.appearanceBonusUsd));
          player.goalBonusUsd = Math.max(0, Math.round(agreedTerms.goalBonusUsd));
          player.cleanSheetBonusUsd = Math.max(0, Math.round(agreedTerms.cleanSheetBonusUsd));
          player.releaseClauseUsd =
            agreedTerms.releaseClauseUsd != null && agreedTerms.releaseClauseUsd > 0
              ? Math.round(agreedTerms.releaseClauseUsd)
              : null;
          player.morale = Math.min(100, Math.round(player.morale + 5));

          const signingBonus = Math.max(0, Math.round(agreedTerms.signingBonusUsd));
          if (signingBonus > 0) {
            userClub.balanceUsd -= signingBonus;
            userClub.transferBudgetUsd = Math.max(0, userClub.transferBudgetUsd - signingBonus);
            if (!world.financeLedger) {
              world.financeLedger = [];
            }
            world.financeLedger.push({
              id: `fin-renew-bonus-${world.currentDate}-${player.id}-${world.financeLedger.length + 1}`,
              clubId: userClubId,
              seasonYear: world.seasonYear,
              month: world.currentDate.slice(0, 7),
              date: world.currentDate,
              category: 'SIGNING_BONUSES',
              amountUsd: -signingBonus,
              description: `Contract renewal signing bonus for ${player.shortName}`,
            });
          }

          res.negotiation.status = 'COMPLETED';
          world.inbox = [
            {
              id: `inbox-renewal-${world.currentDate}-${res.negotiation.id}`,
              date: world.currentDate,
              category: 'TRANSFER',
              subject: `Contract Renewed: ${player.shortName}`,
              body: `${player.name} has signed a new ${years}-year contract with ${userClub.name} running until ${player.contractExpiry} ($${player.wageWeeklyUsd.toLocaleString('en-US')}/wk).`,
              sender: 'Director of Football',
              read: false,
              relatedClubId: userClubId,
              relatedPlayerId: player.id,
            },
            ...world.inbox,
          ];
        } else if (res.negotiation.negotiationType === 'FREE_AGENT') {
          const execRes = executeTransfer(world, {
            playerId: player.id,
            toClubId: userClubId,
            fromClubId: FREE_AGENT_CLUB_ID,
            transferType: 'FREE_AGENT',
            contractTerms: agreedTerms,
            linkedNegotiationId: res.negotiation.id,
            userClubId,
          });
          completedTransfer = execRes.historyEntry;
          pendingTransfer = execRes.pendingTransfer ?? null;
        } else if (res.negotiation.negotiationType === 'BOSMAN') {
          const execRes = executeTransfer(world, {
            playerId: player.id,
            toClubId: userClubId,
            fromClubId: player.clubId,
            transferType: 'BOSMAN',
            contractTerms: agreedTerms,
            linkedNegotiationId: res.negotiation.id,
            userClubId,
          });
          completedTransfer = execRes.historyEntry;
          pendingTransfer = execRes.pendingTransfer ?? null;
        } else {
          // TRANSFER: either linked TransferOffer or active loan optional-buy exercise
          const linkedOffer = res.negotiation.linkedOfferId
            ? (world.transferOffers ?? []).find((o) => o.id === res.negotiation.linkedOfferId)
            : undefined;
          if (linkedOffer) {
            const execRes = executeTransfer(world, {
              playerId: player.id,
              toClubId: userClubId,
              fromClubId: linkedOffer.toClubId,
              transferType: 'PERMANENT',
              upfrontFeeUsd: linkedOffer.upfrontFeeUsd,
              installments: linkedOffer.installments,
              bonuses: linkedOffer.bonuses,
              sellOnPct: linkedOffer.sellOnPct,
              contractTerms: agreedTerms,
              linkedOfferId: linkedOffer.id,
              linkedNegotiationId: res.negotiation.id,
              userClubId,
            });
            completedTransfer = execRes.historyEntry;
            pendingTransfer = execRes.pendingTransfer ?? null;
          } else {
            const activeLoan = (world.activeLoans ?? []).find(
              (l) =>
                l.playerId === player.id &&
                l.borrowingClubId === userClubId &&
                l.status === 'ACTIVE',
            );
            if (!activeLoan) {
              return reply.code(400).send({
                error: 'No linked transfer offer or active loan found to complete transfer.',
              });
            }
            const execRes = executeTransfer(world, {
              playerId: player.id,
              toClubId: userClubId,
              fromClubId: activeLoan.parentClubId,
              transferType: 'LOAN_BUYOUT',
              upfrontFeeUsd: activeLoan.optionalBuyFeeUsd ?? 0,
              contractTerms: agreedTerms,
              linkedLoanId: activeLoan.id,
              linkedNegotiationId: res.negotiation.id,
              userClubId,
            });
            completedTransfer = execRes.historyEntry;
            pendingTransfer = execRes.pendingTransfer ?? null;
          }
        }
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);

      return {
        negotiation: res.negotiation,
        signed: res.signed,
        completedTransfer,
        pendingTransfer,
        player,
      };
    });
  });

  // 11. Withdraw from Agent Contract Negotiation
  app.post('/api/saves/:saveId/contracts/:negotiationId/withdraw', async (req, reply) => {
    const { saveId, negotiationId } = req.params as { saveId: string; negotiationId: string };
    const safeSaveId = assertSafeId(saveId);

    return withSaveLock(config.dataDir, safeSaveId, async () => {
      if (!saveDbExists(config.dataDir, safeSaveId)) {
        return reply.code(404).send({ error: 'Save not found' });
      }

      const meta = getSaveMetaState(config.dataDir, safeSaveId);
      const world = loadWorldSnapshot(config.dataDir, safeSaveId);
      const userClubId = meta.userClubId;

      const existing = (world.contractNegotiations ?? []).find((n) => n.id === negotiationId);
      if (!existing) {
        return reply.code(404).send({ error: 'Contract negotiation not found' });
      }
      if (existing.clubId !== userClubId) {
        return reply.code(403).send({ error: 'You do not have permission to withdraw this negotiation.' });
      }

      const res = withdrawContractNegotiation(world, negotiationId);
      if (res.error || !res.negotiation) {
        return reply.code(400).send({ error: res.error ?? 'Unable to withdraw from contract talks.' });
      }

      persistWorldChanges(config.dataDir, safeSaveId, world);
      return {
        negotiation: res.negotiation,
        linkedOffer: res.linkedOffer ?? null,
      };
    });
  });
}
