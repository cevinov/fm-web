import type { AgreedPlayingTime, Club, Player } from '../types/domain.js';
import { FREE_AGENT_CLUB_ID } from '../types/transfers.js';
import { diffIsoDays } from './windows.js';

export interface PlayerValuation {
  marketValueUsd: number;
  askingPriceUsd: number;
  minAcceptableUsd: number;
}

export interface PlayerInterestEvaluation {
  interested: boolean;
  reason: string;
  willingnessScore: number;
}

const PLAYING_TIME_RANK: Record<AgreedPlayingTime, number> = {
  STAR_PLAYER: 6,
  IMPORTANT_PLAYER: 5,
  REGULAR_STARTER: 4,
  SQUAD_PLAYER: 3,
  IMPACT_SUB: 2,
  FRINGE_PLAYER: 1,
  YOUTH_PROSPECT: 1,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTransferFee(value: number, cap?: number | null): number {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const step = safe >= 5_000_000 ? 100_000 : 25_000;
  let rounded = Math.round(safe / step) * step;
  if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) {
    rounded = Math.min(rounded, Math.round(cap));
  }
  return rounded;
}

function computeAgeAndAbilityProfile(ca: number, pa: number, age: number): {
  effectiveAbility: number;
  ageFactor: number;
} {
  if (age <= 20) {
    return { effectiveAbility: ca * 0.62 + pa * 0.38, ageFactor: 1.32 };
  }
  if (age <= 22) {
    return { effectiveAbility: ca * 0.68 + pa * 0.32, ageFactor: 1.24 };
  }
  if (age <= 26) {
    return { effectiveAbility: ca * 0.78 + pa * 0.22, ageFactor: 1.15 };
  }
  if (age === 27) {
    return { effectiveAbility: ca * 0.84 + pa * 0.16, ageFactor: 1.08 };
  }
  if (age === 28) {
    return { effectiveAbility: ca * 0.9 + pa * 0.1, ageFactor: 0.95 };
  }
  if (age === 29) {
    return { effectiveAbility: ca * 0.93 + pa * 0.07, ageFactor: 0.84 };
  }
  if (age === 30) {
    return { effectiveAbility: ca * 0.96 + pa * 0.04, ageFactor: 0.7 };
  }
  if (age === 31) {
    return { effectiveAbility: ca * 0.97 + pa * 0.03, ageFactor: 0.56 };
  }
  if (age === 32) {
    return { effectiveAbility: ca * 0.98 + pa * 0.02, ageFactor: 0.44 };
  }
  if (age === 33) {
    return { effectiveAbility: ca * 0.99 + pa * 0.01, ageFactor: 0.33 };
  }
  if (age === 34) {
    return { effectiveAbility: ca, ageFactor: 0.24 };
  }
  return { effectiveAbility: ca, ageFactor: 0.17 };
}

function computeContractFactor(player: Player, currentDate: string): number {
  if (player.clubId === FREE_AGENT_CLUB_ID) {
    return 0.7;
  }
  if (!player.contractExpiry) {
    return 0.95;
  }
  const daysRemaining = diffIsoDays(currentDate, player.contractExpiry);
  if (!Number.isFinite(daysRemaining)) {
    return 0.95;
  }
  if (daysRemaining <= 0) {
    return 0.06;
  }
  const months = daysRemaining / 30.4375;
  if (months <= 6) {
    // Near-zero / steep discount within Bosman window (<= 6 months)
    const t = clamp(months / 6, 0, 1);
    return 0.08 + t * 0.18; // 0.08 .. 0.26
  }
  if (months <= 12) {
    const t = clamp((months - 6) / 6, 0, 1);
    return 0.38 + t * 0.4; // 0.38 .. 0.78
  }
  if (months <= 24) {
    const t = clamp((months - 12) / 12, 0, 1);
    return 0.78 + t * 0.22; // 0.78 .. 1.00
  }
  if (months <= 36) {
    return 1.0;
  }
  return 1.06;
}

/**
 * Computes deterministic USD market value, asking price, and minimum acceptable price
 * from CA, PA, age curve, remaining contract duration, club reputation, squad status,
 * and release clause cap.
 */
export function calculatePlayerValuation(
  player: Player,
  club: Club | undefined,
  currentDate: string,
): PlayerValuation {
  const ca = clamp(player.hidden.ca, 45, 200);
  const pa = clamp(Math.max(ca, player.hidden.pa), 45, 200);
  const age = clamp(player.age, 15, 45);

  const { effectiveAbility, ageFactor } = computeAgeAndAbilityProfile(ca, pa, age);
  const baseRaw = Math.pow(Math.max(0.1, effectiveAbility - 50) / 130, 3.35) * 95_000_000 * ageFactor;

  const repFactor =
    club && player.clubId !== FREE_AGENT_CLUB_ID
      ? 0.86 + clamp((club.reputation - 4000) / 5200, 0, 1) * 0.28
      : 1.0;
  const contractFactor = computeContractFactor(player, currentDate);

  const rawMarketValue = Math.max(50_000, baseRaw * repFactor * contractFactor);
  const marketValueUsd = Math.max(50_000, roundTransferFee(rawMarketValue));

  if (player.clubId === FREE_AGENT_CLUB_ID) {
    return {
      marketValueUsd,
      askingPriceUsd: 0,
      minAcceptableUsd: 0,
    };
  }

  let askingMult = 1.12;
  let minMult = 0.94;

  const status = player.transferStatus ?? 'NONE';
  if (status === 'TRANSFER_LISTED') {
    askingMult = 0.8;
    minMult = 0.72;
  } else if (status === 'NOT_FOR_SALE') {
    askingMult = 1.4;
    minMult = 1.28;
  } else if (status === 'LOAN_LISTED') {
    askingMult = 1.05;
    minMult = 0.9;
  } else if (
    player.agreedPlayingTime === 'STAR_PLAYER' ||
    player.agreedPlayingTime === 'IMPORTANT_PLAYER'
  ) {
    askingMult = 1.25;
    minMult = 1.12;
  }

  const releaseClauseCap =
    typeof player.releaseClauseUsd === 'number' &&
    Number.isFinite(player.releaseClauseUsd) &&
    player.releaseClauseUsd > 0
      ? player.releaseClauseUsd
      : null;

  let rawAsking = rawMarketValue * askingMult;
  let rawMin = rawMarketValue * minMult;

  if (
    typeof player.askingPriceUsd === 'number' &&
    Number.isFinite(player.askingPriceUsd) &&
    player.askingPriceUsd > 0
  ) {
    rawAsking = player.askingPriceUsd;
    rawMin = Math.min(rawAsking * 0.9, Math.max(rawAsking * 0.8, rawMin * 0.85));
  }

  const askingPriceUsd = Math.max(
    releaseClauseCap ? Math.min(50_000, releaseClauseCap) : 50_000,
    roundTransferFee(rawAsking, releaseClauseCap),
  );
  const minAcceptableUsd = Math.min(
    askingPriceUsd,
    Math.max(
      releaseClauseCap ? Math.min(50_000, releaseClauseCap) : 50_000,
      roundTransferFee(rawMin, releaseClauseCap),
    ),
  );

  return {
    marketValueUsd,
    askingPriceUsd,
    minAcceptableUsd,
  };
}

/**
 * Computes a fair baseline weekly wage in USD given player ability, age, and club reputation.
 */
export function computeFairWeeklyWageUsd(player: Player, clubReputation: number): number {
  const ca = clamp(player.hidden.ca, 45, 200);
  const rep = clamp(clubReputation, 3000, 10_000);
  const tierFactor = 0.45 + Math.pow(Math.max(0, rep - 3500) / 6000, 1.45) * 1.45;
  const baseRaw = Math.pow(Math.max(0.1, ca - 45) / 145, 2.85) * 210_000 * tierFactor;
  const ageFactor =
    player.age <= 20
      ? 0.82
      : player.age <= 23
        ? 0.93
        : player.age <= 30
          ? 1.04
          : player.age <= 33
            ? 0.92
            : 0.78;
  const raw = Math.max(1_500, baseRaw * ageFactor);
  return Math.max(1_500, Math.round(raw / 500) * 500);
}

/**
 * Evaluates whether a player is willing to open contract or loan talks with `targetClub`.
 */
export function evaluatePlayerInterest(
  player: Player,
  targetClub: Club,
  currentClub: Club | undefined,
  proposedPlayingTime?: AgreedPlayingTime,
): PlayerInterestEvaluation {
  // Own-club renewal is generally open unless morale/happiness has completely collapsed.
  if (currentClub && currentClub.id === targetClub.id) {
    const score = clamp(Math.round(72 + ((player.morale - 60) / 40) * 18), 45, 95);
    return {
      interested: true,
      reason: 'Player is open to discussing a contract renewal.',
      willingnessScore: score,
    };
  }

  const isFreeAgent = player.clubId === FREE_AGENT_CLUB_ID || !currentClub;
  const isListed =
    player.transferStatus === 'TRANSFER_LISTED' || player.transferStatus === 'LOAN_LISTED';
  const isFringeOrYouth =
    player.agreedPlayingTime === 'FRINGE_PLAYER' ||
    player.agreedPlayingTime === 'IMPACT_SUB' ||
    player.agreedPlayingTime === 'YOUTH_PROSPECT';

  // Natural club reputation matching player CA (calibrated to generator.ts curve)
  const naturalRep = 3500 + ((clamp(player.hidden.ca, 45, 200) - 45) / 118) * 5500;

  let score = 60;
  let rivalBlocked = false;
  let playingTimeBlocked = false;
  let statureBlocked = false;

  if (isFreeAgent) {
    score += 22;
    const abilityGap = targetClub.reputation - naturalRep;
    if (abilityGap < -1400) {
      const penalty = Math.max(-55, (abilityGap + 1400) / 35);
      score += penalty;
      if (penalty <= -25) {
        statureBlocked = true;
      }
    }
  } else {
    const repDelta = targetClub.reputation - currentClub.reputation;
    if (repDelta >= 0) {
      score += Math.min(25, repDelta / 80);
    } else {
      let downPenalty = Math.max(-58, repDelta / 45);
      if (isListed) {
        downPenalty *= 0.45;
      } else if (isFringeOrYouth) {
        downPenalty *= 0.65;
      }
      score += downPenalty;
      if (downPenalty <= -22) {
        statureBlocked = true;
      }
    }

    const abilityGap = targetClub.reputation - naturalRep;
    if (abilityGap < -1000) {
      let abilityPenalty = Math.max(-45, (abilityGap + 1000) / 40);
      if (isListed && isFringeOrYouth) {
        abilityPenalty *= 0.5;
      }
      score += abilityPenalty;
      if (abilityPenalty <= -18) {
        statureBlocked = true;
      }
    }

    if (isListed) {
      score += 14;
    }
    if (isFringeOrYouth) {
      score += 8;
    }

    const isRival =
      Boolean(currentClub.rivalClubIds?.includes(targetClub.id)) ||
      Boolean(targetClub.rivalClubIds?.includes(currentClub.id));
    if (isRival) {
      score -= 28;
      if (player.hidden.loyalty >= 14) {
        score -= 12;
      }
      rivalBlocked = true;
    }

    if (repDelta < -800 && player.hidden.ambition >= 14) {
      score -= 8;
    }
    if (player.morale < 45) {
      score += 8;
    }
  }

  if (proposedPlayingTime) {
    const proposedRank = PLAYING_TIME_RANK[proposedPlayingTime];
    const currentRank = PLAYING_TIME_RANK[player.agreedPlayingTime];
    const diff = proposedRank - currentRank;
    if (diff > 0) {
      score += Math.min(18, diff * 5);
    } else if (diff < 0) {
      const ptPenalty = Math.max(-32, diff * 9);
      score += ptPenalty;
      if (ptPenalty <= -18) {
        playingTimeBlocked = true;
      }
    }
  }

  const willingnessScore = clamp(Math.round(score), 0, 100);
  const interested = willingnessScore >= 40;

  if (!interested) {
    if (rivalBlocked && !statureBlocked) {
      return {
        interested: false,
        reason: 'Player refuses to join a fierce rival club.',
        willingnessScore,
      };
    }
    if (playingTimeBlocked && !statureBlocked) {
      return {
        interested: false,
        reason: 'Player is not interested in the proposed playing time role.',
        willingnessScore,
      };
    }
    if (statureBlocked) {
      return {
        interested: false,
        reason: 'Player is not currently interested in joining your club due to the gap in club stature.',
        willingnessScore,
      };
    }
    return {
      interested: false,
      reason: 'Player is not currently interested in joining your club.',
      willingnessScore,
    };
  }

  return {
    interested: true,
    reason:
      willingnessScore >= 75
        ? 'Player is very eager to join your club.'
        : 'Player is interested in discussing terms with your club.',
    willingnessScore,
  };
}
