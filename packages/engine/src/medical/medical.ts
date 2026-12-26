import type { Club, Player, WorldSnapshot } from '../types/domain.js';
import type {
  InjuryRiskLevel,
  MedicalActionType,
  PlayerInjuryRiskReport,
  TrainingIntensity,
} from '../types/m3.js';

/**
 * Computes a club's daily injury recovery multiplier (>1.0 heals faster) from
 * medical facilities, physios, and sports science staff.
 */
export function computeClubRecoveryMultiplier(club: Club): number {
  const composite =
    club.facilities.medical * 0.38 +
    club.staffSummary.medical * 0.4 +
    club.staffSummary.sportsScience * 0.22;
  const norm = Math.max(0, Math.min(1, (composite - 1) / 19));
  return Number((0.8 + norm * 0.55).toFixed(2)); // 0.80x..1.35x
}

/**
 * Evaluates a player's injury risk score (0..100), risk level, and plain-English
 * risk factors accounting for club medical staff and training intensity.
 */
export function assessPlayerInjuryRisk(
  club: Club,
  player: Player,
  intensity: TrainingIntensity = 'NORMAL',
): PlayerInjuryRiskReport {
  const factors: string[] = [];
  let score = 10;

  const condDeficit = Math.max(0, 100 - player.condition);
  if (condDeficit >= 25) {
    score += 24;
    factors.push('Low match condition');
  } else if (condDeficit >= 15) {
    score += 13;
    factors.push('Moderate condition deficit');
  } else if (condDeficit >= 8) {
    score += 5;
  }

  if (player.fatigue >= 60) {
    score += 22;
    factors.push('Heavy accumulated fatigue');
  } else if (player.fatigue >= 35) {
    score += 12;
    factors.push('Rising fatigue load');
  } else if (player.fatigue >= 20) {
    score += 5;
  }

  if (player.hidden.injuryProneness >= 15) {
    score += 18;
    factors.push('High injury proneness');
  } else if (player.hidden.injuryProneness >= 11) {
    score += 8;
    factors.push('Moderate injury proneness');
  }

  if (player.age >= 32) {
    score += 12;
    factors.push('Veteran workload vulnerability');
  } else if (player.age >= 29) {
    score += 5;
  }

  if (player.sharpness < 50) {
    score += 8;
    factors.push('Low match sharpness');
  }

  const knock: 0 | 1 | 2 =
    player.knockSeverity === 2 ? 2 : player.knockSeverity === 1 ? 1 : 0;
  if (knock === 2 || player.injuryDaysRemaining > 0) {
    score += 26;
    factors.push(player.injuryType ? `Active injury (${player.injuryType})` : 'Recovering from injury');
  } else if (knock === 1) {
    score += player.playThroughKnock ? 26 : 16;
    factors.push(
      player.playThroughKnock
        ? 'Playing through knock (2.5x re-injury risk)'
        : 'Carrying minor knock',
    );
  }

  if (intensity === 'HEAVY') {
    score += 11;
    factors.push('Heavy team training intensity');
  } else if (intensity === 'LIGHT') {
    score -= 8;
  }

  if (player.lightRehab) {
    score -= 8;
    factors.push('On light rehab program');
  }
  if ((player.restDaysRemaining ?? 0) > 0) {
    score -= 12;
    factors.push(`Resting (${player.restDaysRemaining}d remaining)`);
  }

  const medComposite =
    club.facilities.medical * 0.35 +
    club.staffSummary.medical * 0.4 +
    club.staffSummary.sportsScience * 0.25;
  const mitigation = Math.round(((medComposite - 8) / 12) * 14);
  score = Math.max(0, Math.min(100, Math.round(score - mitigation)));

  const riskLevel: InjuryRiskLevel =
    score >= 75 ? 'CRITICAL' : score >= 55 ? 'HIGH' : score >= 30 ? 'MODERATE' : 'LOW';

  return {
    playerId: player.id,
    playerName: player.name,
    primaryPosition: player.primaryPosition,
    age: player.age,
    condition: player.condition,
    fatigue: player.fatigue,
    sharpness: player.sharpness,
    knockSeverity: knock,
    injuryDaysRemaining: player.injuryDaysRemaining,
    injuryType: player.injuryType,
    restDaysRemaining: player.restDaysRemaining ?? 0,
    lightRehab: Boolean(player.lightRehab),
    playThroughKnock: Boolean(player.playThroughKnock),
    riskScore: score,
    riskLevel,
    riskFactors: factors,
  };
}

/**
 * Applies a Medical Centre action (`REST_DAYS`, `LIGHT_REHAB`, or `CLEAR_KNOCK_OVERRIDE`)
 * to a player owned by `clubId`.
 */
export function applyMedicalAction(
  world: WorldSnapshot,
  clubId: string,
  playerId: string,
  action: MedicalActionType,
  options?: { days?: number; enabled?: boolean },
): { report?: PlayerInjuryRiskReport; error?: string } {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return { error: 'Club not found.' };

  const player = world.players.find((p) => p.id === playerId && p.clubId === clubId);
  if (!player) return { error: 'Player not found at this club.' };

  const plan = (world.trainingPlans ?? []).find((t) => t.clubId === clubId);
  const intensity = plan?.intensity ?? 'NORMAL';

  if (action === 'REST_DAYS') {
    const days = Math.max(0, Math.min(14, Math.round(options?.days ?? 3)));
    player.restDaysRemaining = days;
    if (days > 0) {
      player.fatigue = Math.max(0, Number((player.fatigue - days * 1.5).toFixed(1)));
      player.condition = Math.min(100, Number((player.condition + days * 0.8).toFixed(1)));
    }
  } else if (action === 'LIGHT_REHAB') {
    player.lightRehab = options?.enabled ?? !player.lightRehab;
  } else if (action === 'CLEAR_KNOCK_OVERRIDE') {
    player.playThroughKnock = options?.enabled ?? !player.playThroughKnock;
  } else {
    return { error: 'Unknown medical action.' };
  }

  return { report: assessPlayerInjuryRisk(club, player, intensity) };
}